import { supabaseAdmin } from '@/lib/supabase/admin';

/**
 * Whether /signup shows the invite-only wall to a visitor with no
 * invitation. Mirrors beta_program.gate_enabled, the switch
 * handle_new_user() and bootstrap_staff_account() enforce, so the page
 * and the database cannot disagree about whether sign-up is open.
 *
 * A failed or empty read answers false and shows the form: the
 * database still refuses an uninvited sign-up while the gate is on,
 * and says so, whereas a wall shown in error turns away someone who is
 * allowed in.
 */
export async function signupInviteRequired(): Promise<boolean> {
  try {
    const { data, error } = await supabaseAdmin()
      .from('beta_program')
      .select('gate_enabled')
      .maybeSingle();
    if (error || !data) return false;
    return data.gate_enabled === true;
  } catch {
    return false;
  }
}
