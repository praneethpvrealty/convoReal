import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  alteredPolicyIn,
  AUTH_SCHEMA,
  canRunPostgres,
  functionIn,
  key,
  latestAlteredPolicy,
  latestFunction,
  list,
  migrations,
  quote,
  scratchPostgres,
} from './scratch-postgres';

const PREVIOUS_FUNCTION = '20261007081838_member_management_read_only.sql';
const PREVIOUS_POLICY = '20261005083357_workspace_write_read_only_rls.sql';
const GUARDED = /^\d{14}_leader_manages_only_own_team\.sql$/;
const REFUSAL = 'Leaders can only change the members of their own team';
const GUARD = `    IF EXISTS (
         SELECT 1 FROM teams
         WHERE id IN (p_team_id, v_target_team_id)
           AND id IS DISTINCT FROM v_caller_team_id
           AND leader_id IS DISTINCT FROM v_caller_id
       ) THEN
      RAISE EXCEPTION '${REFUSAL}'
        USING ERRCODE = '42501';
    END IF;
`;
const PREVIOUS_GUARD = `    IF p_team_id IS NOT NULL AND p_team_id <> v_caller_team_id THEN
      RAISE EXCEPTION 'Leaders can only assign agents to their own team'
        USING ERRCODE = '42501';
    END IF;
`;

describe('[ACC-032] set_member_team, as written', () => {
  it('replaces the own-team check and changes nothing else', () => {
    const file = migrations.find((name) => GUARDED.test(name))!;
    const body = functionIn(file, 'set_member_team')!;
    expect(body.split(GUARD)).toHaveLength(2);
    expect(
      body
        .replace(GUARD, PREVIOUS_GUARD)
        .replace('  v_target_team_id UUID;\n', '')
        .replace(
          `SELECT account_id, org_role, team_id
  INTO v_target_account_id, v_target_role, v_target_team_id`,
          `SELECT account_id, org_role
  INTO v_target_account_id, v_target_role`
        )
    ).toBe(functionIn(PREVIOUS_FUNCTION, 'set_member_team'));
  });
});

const PEOPLE = {
  owner: ['ours', 'org_manager', null],
  coordinator: ['ours', 'org_coordinator', null],
  'new leader': ['ours', 'org_leader', null],
  'West leader': ['ours', 'org_leader', null],
  'North leader': ['ours', 'org_leader', 'North'],
  'North deputy': ['ours', 'org_leader', 'North'],
  'East leader in North': ['ours', 'org_leader', 'North'],
  'former South leader': ['ours', 'org_agent', null],
  viewer: ['ours', 'org_agent', null],
  'free agent': ['ours', 'org_agent', null],
  'North agent': ['ours', 'org_agent', 'North'],
  'West agent': ['ours', 'org_agent', 'West'],
  'South agent': ['ours', 'org_agent', 'South'],
  'outside owner': ['theirs', 'org_manager', null],
  'outside leader': ['theirs', 'org_leader', null],
  'outside agent': ['theirs', 'org_agent', 'Outside'],
} as const;
type Person = keyof typeof PEOPLE;

const TEAMS = {
  North: ['ours', 'North leader'],
  West: ['ours', 'West leader'],
  East: ['ours', 'East leader in North'],
  South: ['ours', 'former South leader'],
  Empty: ['ours', null],
  Outside: ['theirs', 'outside leader'],
} as const;
type Team = keyof typeof TEAMS;

const OWN_TEAMS: Partial<Record<Person, readonly Team[]>> = {
  'new leader': [],
  'West leader': ['West'],
  'North leader': ['North'],
  'North deputy': ['North'],
  'East leader in North': ['North', 'East'],
};

const SIGNED_OUT = 'nobody signed in';
const NO_TEAM = 'no team';
const people = Object.keys(PEOPLE) as Person[];
const teams = Object.keys(TEAMS) as Team[];
const ours = people.filter((name) => PEOPLE[name][0] === 'ours');
const ourAgents = ours.filter((name) => PEOPLE[name][1] === 'org_agent');
const ourTeams = teams.filter((name) => TEAMS[name][0] === 'ours');
const leaders = Object.keys(OWN_TEAMS) as Person[];

const movableBy = (leader: Person) =>
  ourAgents.filter((name) => {
    const team = PEOPLE[name][2];
    return team === null || OWN_TEAMS[leader]!.includes(team);
  });

const schema = () => `${AUTH_SCHEMA}
CREATE TABLE teams (id uuid PRIMARY KEY, name text, account_id uuid, leader_id uuid);
CREATE TABLE profiles (
  user_id uuid PRIMARY KEY, name text, account_id uuid, org_role org_role_enum,
  team_id uuid REFERENCES teams(id) ON DELETE SET NULL,
  is_read_only boolean NOT NULL DEFAULT false
);
INSERT INTO teams VALUES ${list(
  TEAMS,
  (name, [account, leader]) =>
    `${key(name)}, ${quote(name)}, ${key(account)}, ${key(leader)}`
)};
INSERT INTO profiles VALUES ${list(
  PEOPLE,
  (name, [account, role, team]) =>
    `${key(name)}, ${quote(name)}, ${key(account)}, '${role}', ${key(team)}, ${name === 'viewer'}`
)};
CREATE TABLE accounts (id uuid PRIMARY KEY, status text NOT NULL DEFAULT 'active');
INSERT INTO accounts (id) SELECT DISTINCT account_id FROM profiles WHERE account_id IS NOT NULL;
GRANT SELECT ON profiles, teams TO anon, authenticated;
GRANT UPDATE ON teams TO anon, authenticated;
${['is_account_member', 'is_account_writer'].map(latestFunction).join('\n')}
ALTER TABLE teams ENABLE ROW LEVEL SECURITY;
CREATE POLICY teams_select ON teams FOR SELECT USING (is_account_member(account_id));
CREATE POLICY teams_update ON teams FOR UPDATE USING (false);
`;

const asEveryone = (columns: string, body: string) => `
CREATE TEMP TABLE attempt (caller text, ${columns});
GRANT ALL ON attempt TO anon, authenticated;
DO $$
DECLARE
  who record; member record; team record; outcome text; changed int;
BEGIN
  FOR who IN
    SELECT user_id, name FROM profiles UNION ALL SELECT NULL, '${SIGNED_OUT}'
  LOOP
    PERFORM set_config('request.jwt.claim.sub', COALESCE(who.user_id::text, ''), true);
    ${body}
  END LOOP;
END $$;
SELECT json_agg(attempt) FROM attempt;
`;

const asCaller = `EXECUTE 'SET LOCAL ROLE ' || CASE WHEN who.user_id IS NULL THEN 'anon' ELSE 'authenticated' END;`;

const everyMove = asEveryone(
  'member text, team text, outcome text',
  `FOR member IN SELECT user_id, name FROM profiles LOOP
      FOR team IN SELECT * FROM (VALUES ${list(TEAMS, (name) => `${key(name)}, ${quote(name)}`)}, (NULL, '${NO_TEAM}')) t(id, name) LOOP
        ${asCaller}
        BEGIN
          PERFORM set_member_team(member.user_id, team.id);
          outcome := CASE WHEN EXISTS (
            SELECT 1 FROM profiles
            WHERE user_id = member.user_id AND team_id IS NOT DISTINCT FROM team.id
          ) THEN 'moved' ELSE 'ignored' END;
          RAISE EXCEPTION USING ERRCODE = 'ZZ001';
        EXCEPTION
          WHEN SQLSTATE 'ZZ001' THEN NULL;
          WHEN insufficient_privilege THEN outcome := SQLERRM;
        END;
        INSERT INTO attempt VALUES (who.name, member.name, team.name, outcome);
        RESET ROLE;
      END LOOP;
    END LOOP;`
);

const everyTeamEdit = asEveryone(
  'team text, new_leader text, changed boolean',
  `FOR team IN SELECT * FROM (VALUES ${list(TEAMS, (name) => `${key(name)}, ${quote(name)}`)}) t(id, name) LOOP
      FOR member IN SELECT user_id, name FROM profiles LOOP
        ${asCaller}
        BEGIN
          UPDATE teams SET leader_id = member.user_id WHERE id = team.id;
          GET DIAGNOSTICS changed = ROW_COUNT;
          RAISE EXCEPTION USING ERRCODE = 'ZZ001';
        EXCEPTION
          WHEN SQLSTATE 'ZZ001' THEN NULL;
          WHEN insufficient_privilege THEN changed := 0;
        END;
        INSERT INTO attempt VALUES (who.name, team.name, member.name, changed = 1);
        RESET ROLE;
      END LOOP;
    END LOOP;`
);

interface Move {
  caller: string;
  member: Person;
  team: Team | typeof NO_TEAM;
  outcome: string;
}

interface TeamEdit {
  caller: string;
  team: Team;
  new_leader: Person;
  changed: boolean;
}

describe.skipIf(!canRunPostgres)(
  '[ACC-032] team membership, changed directly by signed-in people',
  () => {
    const { start, stop, sql } = scratchPostgres('leader-team');
    let before: Move[] = [];
    let after: Move[] = [];
    let editsBefore: TeamEdit[] = [];
    let editsAfter: TeamEdit[] = [];

    beforeAll(() => {
      start();
      sql('postgres', schema());
      sql('postgres', 'CREATE DATABASE previous TEMPLATE postgres;');
      sql('previous', functionIn(PREVIOUS_FUNCTION, 'set_member_team')!);
      sql(
        'previous',
        alteredPolicyIn(PREVIOUS_POLICY, 'teams', 'teams_update')!
      );
      sql('postgres', latestFunction('set_member_team'));
      sql('postgres', latestAlteredPolicy('teams', 'teams_update'));
      before = JSON.parse(sql('previous', everyMove)) as Move[];
      after = JSON.parse(sql('postgres', everyMove)) as Move[];
      editsBefore = JSON.parse(sql('previous', everyTeamEdit)) as TeamEdit[];
      editsAfter = JSON.parse(sql('postgres', everyTeamEdit)) as TeamEdit[];
    }, 60_000);

    afterAll(stop);

    const id = ({ caller, member, team }: Move) =>
      `${caller}: ${member} > ${team}`;
    const moved = (moves: Move[], caller?: string) =>
      moves
        .filter((move) => move.outcome === 'moved')
        .filter((move) => caller === undefined || move.caller === caller)
        .map(id)
        .sort();
    const every = (
      caller: string,
      members: readonly Person[],
      to: readonly Move['team'][]
    ) =>
      members
        .flatMap((member) => to.map((team) => `${caller}: ${member} > ${team}`))
        .sort();
    const led = (edits: TeamEdit[], caller: string) => [
      ...new Set(
        edits
          .filter((edit) => edit.caller === caller && edit.changed)
          .map((edit) => edit.team)
      ),
    ];

    it('tries every caller, member and team', () => {
      const count = (people.length + 1) * people.length * (teams.length + 1);
      expect(before).toHaveLength(count);
      expect(after).toHaveLength(count);
      expect(after.filter(({ outcome }) => outcome === 'ignored')).toEqual([]);
    });

    it('let a leader with no team put any agent in any team before', () => {
      expect(moved(before, 'new leader')).toEqual(
        every('new leader', ourAgents, [...ourTeams, NO_TEAM])
      );
    });

    it.each(ourTeams)('refuses a leader with no team the %s team', (team) => {
      const attempts = after.filter(
        (move) =>
          move.caller === 'new leader' &&
          move.team === team &&
          ourAgents.includes(move.member)
      );
      expect(attempts).toHaveLength(ourAgents.length);
      for (const attempt of attempts) {
        expect(attempt.outcome).toBe(REFUSAL);
      }
    });

    it.each(leaders)('keeps the %s to their own teams', (leader) => {
      const own = OWN_TEAMS[leader]!;
      expect(moved(after, leader)).toEqual(
        every(leader, movableBy(leader), [...own, NO_TEAM])
      );
    });

    it('refuses a leader an agent of another team, who could be taken before', () => {
      const take = every(
        'North leader',
        ['South agent', 'West agent'],
        ['North']
      );
      expect(moved(before)).toEqual(expect.arrayContaining(take));
      expect(
        after.filter((move) => take.includes(id(move))).map((m) => m.outcome)
      ).toEqual([REFUSAL, REFUSAL]);
    });

    it('lets the owner put anyone in the workspace in any team', () => {
      expect(moved(after, 'owner')).toEqual(
        every('owner', ours, [...ourTeams, NO_TEAM])
      );
    });

    it.each([
      'coordinator',
      'former South leader',
      'viewer',
      'North agent',
      SIGNED_OUT,
    ])('refuses the %s', (caller) => {
      expect(moved(after, caller)).toEqual([]);
    });

    it('never reaches another workspace', () => {
      for (const move of after.filter(({ outcome }) => outcome === 'moved')) {
        const workspace = PEOPLE[move.caller as Person][0];
        expect(PEOPLE[move.member][0]).toBe(workspace);
        if (move.team !== NO_TEAM) {
          expect(TEAMS[move.team][0]).toBe(workspace);
        }
      }
    });

    it('allows nothing new except a leader’s second team', () => {
      const could = new Set(moved(before));
      expect(moved(after).filter((move) => !could.has(move))).toEqual(
        every('East leader in North', movableBy('East leader in North'), [
          'East',
        ])
      );
    });

    it('lets a leader edit only the teams that name them', () => {
      for (const leader of leaders) {
        expect(led(editsBefore, leader)).toEqual(ourTeams);
        expect(led(editsAfter, leader)).toEqual(
          ourTeams.filter((team) => TEAMS[team][1] === leader)
        );
      }
      expect(led(editsAfter, 'owner')).toEqual(ourTeams);
    });

    it('still lets a leader hand their own team over', () => {
      expect(
        editsAfter
          .filter((edit) => edit.caller === 'West leader' && edit.changed)
          .map((edit) => edit.new_leader)
      ).toEqual(expect.arrayContaining(ours));
    });

    it('does not let a leader name themselves on a team to get past the check', () => {
      const nameThemselvesFirst = `
        BEGIN;
        SELECT set_config('request.jwt.claim.sub', ${key('new leader')}::text, true) \\g /dev/null
        SET LOCAL ROLE authenticated;
        UPDATE teams SET leader_id = ${key('new leader')} WHERE id = ${key('South')};
        DO $$ BEGIN
          PERFORM set_member_team(${key('free agent')}, ${key('South')});
        EXCEPTION WHEN insufficient_privilege THEN NULL; END $$;
        RESET ROLE;
        SELECT COALESCE(t.name, '${NO_TEAM}') FROM profiles p LEFT JOIN teams t ON t.id = p.team_id
        WHERE p.user_id = ${key('free agent')};
        ROLLBACK;`;
      expect(
        sql(
          'postgres',
          `BEGIN; ${alteredPolicyIn(PREVIOUS_POLICY, 'teams', 'teams_update')} ${nameThemselvesFirst.replace('BEGIN;', '')}`
        )
      ).toBe('South');
      expect(sql('postgres', nameThemselvesFirst)).toBe(NO_TEAM);
    });
  }
);
