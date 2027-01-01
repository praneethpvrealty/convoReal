import { describe, expect, it } from 'vitest';
import {
  localityLabelsMatch,
  localityRowPrefilter,
  parentLocalityLabel,
  localityStems,
  localityStemProbe,
  normalizeLocalityLabel,
  rowMatchesBengaluruZone,
  rowMatchesLocality,
  textContainsLocality,
  textNamesLocality,
} from './locality-match';
import {
  canonicalBengaluruZone,
  extractBengaluruZones,
} from './bengaluru-zones';

describe('Bengaluru zones', () => {
  it('normalizes Bangalore and Bengaluru spellings', () => {
    expect(canonicalBengaluruZone('South Bangalore')).toBe('South Bengaluru');
    expect(canonicalBengaluruZone('north east Bengaluru zone')).toBe(
      'North-East Bengaluru'
    );
    expect(canonicalBengaluruZone('CBD')).toBe('CBD & Off-CBD');
    expect(canonicalBengaluruZone('Outer Ring Road')).toBe('ORR');
    expect(canonicalBengaluruZone('PBD East')).toBe('PBD East');
  });

  it('extracts zones from a longer requirement', () => {
    expect(
      extractBengaluruZones('Looking in South Bangalore or East Bengaluru')
    ).toEqual(['South Bengaluru', 'East Bengaluru']);
    expect(
      extractBengaluruZones('East Bengaluru, not South Bangalore')
    ).toEqual(['East Bengaluru']);
    expect(
      extractBengaluruZones('CBD, ORR or PBD South are all acceptable')
    ).toEqual(['CBD & Off-CBD', 'ORR', 'PBD South']);
  });
});

describe('normalizeLocalityLabel', () => {
  it('[PRP-001] collapses dotted locality initials without changing ordinary words', () => {
    expect(normalizeLocalityLabel('J. P. Nagar, Bengaluru')).toBe('JP Nagar');
    expect(normalizeLocalityLabel('B.T.M. Layout')).toBe('BTM Layout');
    expect(normalizeLocalityLabel('A Cross, Bengaluru')).toBe('A Cross');
  });
});

describe('localityStems', () => {
  it('splits fused nagar suffixes', () => {
    expect(localityStems('Suryanagar')).toEqual(['surya']);
    expect(localityStems('Vijayanagara')).toEqual(['vijaya']);
  });

  it('drops generic designator tokens', () => {
    expect(localityStems('Surya City')).toEqual(['surya']);
    expect(localityStems('HSR Layout')).toEqual(['hsr']);
    expect(localityStems('Bommasandra Industrial Area')).toEqual([
      'bommasandra',
    ]);
  });

  it('keeps short names whole instead of over-stripping', () => {
    // remainder "sri" would be too short — "Srinagar" is its own place
    expect(localityStems('Srinagar')).toEqual(['srinagar']);
  });

  it('folds trailing plural s', () => {
    expect(localityStems('Electronics City')).toEqual(['electronic']);
  });
});

describe('textContainsLocality', () => {
  it('keeps plain substring matches', () => {
    expect(
      textContainsLocality(
        'Bommasandra Industrial Area, Karnataka',
        'Bommasandra'
      )
    ).toBe(true);
  });

  it('[INB-003] takes the plain name only from the start of a word', () => {
    expect(textContainsLocality('Bommanahalli', 'HAL')).toBe(false);
    expect(textContainsLocality('Vijayanagara', 'Agara')).toBe(false);
    expect(textContainsLocality('Vijayanagar, Attiguppe', 'Jayanagar')).toBe(
      false
    );
    expect(textContainsLocality('HAL 3rd Stage', 'HAL')).toBe(true);
    expect(textContainsLocality('Agara, HSR Layout', 'Agara')).toBe(true);
    expect(textContainsLocality('Jayanagar 4th Block', 'Jayanagar')).toBe(true);
  });

  it('[INB-003] lets only a name of five letters or more run on into an ending', () => {
    expect(textContainsLocality('Sarjapura, Kodathi', 'Sarjapur')).toBe(true);
    expect(textContainsLocality('Chikkaballapura', 'Chikkaballapur')).toBe(
      true
    );
    expect(textContainsLocality('Domluru', 'Domlur')).toBe(true);
    expect(textContainsLocality('Halasuru', 'HAL')).toBe(false);
    expect(textContainsLocality('Bellandur', 'BEL')).toBe(false);
    expect(textContainsLocality('Off BEL Road (New BEL Road)', 'BEL')).toBe(
      true
    );
  });

  it('[INB-003] does not read a name into a longer one that shares its stem', () => {
    expect(textContainsLocality('Vijaya Bank Layout', 'Vijayanagar')).toBe(
      false
    );
    expect(
      textContainsLocality(
        'near Vijaya Bank Layout, Bannerghatta road, Bilekahalli',
        'Vijaya Nagar'
      )
    ).toBe(false);
    expect(textContainsLocality('HSR Teachers Colony', 'HSR Layout')).toBe(
      true
    );
    expect(textContainsLocality('KR Puram', 'KR Road')).toBe(false);
    expect(textContainsLocality('Vijaya Nagar 2nd Stage', 'Vijayanagar')).toBe(
      true
    );
    expect(
      textContainsLocality('Vijayanagara, Bengaluru', 'Vijaya Nagar')
    ).toBe(true);
    expect(
      textContainsLocality('Vijaya Bank Layout', 'Vijaya Bank Colony')
    ).toBe(true);
    expect(textContainsLocality('Suryanagar Anekal Taluk', 'Surya City')).toBe(
      true
    );
  });

  it('matches Suryanagar against a Surya City address', () => {
    expect(
      textContainsLocality('Surya City Layout, Chandapura', 'Suryanagar')
    ).toBe(true);
  });

  it('matches Surya City against a Suryanagar address', () => {
    expect(textContainsLocality('Suryanagar, Anekal Taluk', 'Surya City')).toBe(
      true
    );
  });

  it('matches Electronic City against Electronics City Phase 1', () => {
    expect(
      textContainsLocality(
        'Neeladri Road, Electronics City Phase 1',
        'Electronic City'
      )
    ).toBe(true);
  });

  it('does not equate different localities sharing a designator', () => {
    expect(textContainsLocality('Surya City Layout', 'Electronic City')).toBe(
      false
    );
    expect(textContainsLocality('BTM Layout', 'HSR Layout')).toBe(false);
  });

  it('requires every stem of the label to be present', () => {
    expect(
      textContainsLocality('Sarjapur Main Road', 'Sarjapur Attibele Road')
    ).toBe(false);
  });

  it('is false for empty labels', () => {
    expect(textContainsLocality('Surya City Layout', '')).toBe(false);
  });

  it('keeps substring behavior for designator-only labels', () => {
    expect(textContainsLocality('Surya City Layout', 'Layout')).toBe(true);
    expect(textContainsLocality('Surya Enclave', 'Layout')).toBe(false);
  });
});

describe('localityStemProbe', () => {
  it('returns the stem when it differs from the label', () => {
    expect(localityStemProbe('Suryanagar')).toBe('surya');
    expect(localityStemProbe('Electronic City')).toBe('electronic');
    expect(localityStemProbe('Surya City')).toBe('surya');
  });

  it('returns null when the label is already its own stem', () => {
    expect(localityStemProbe('Whitefield')).toBeNull();
  });

  it('returns null for short or multi-stem labels', () => {
    expect(localityStemProbe('HSR Layout')).toBeNull(); // stem "hsr" too short
    expect(localityStemProbe('Sarjapur Attibele Road')).toBeNull();
  });
});

describe('rowMatchesLocality', () => {
  // PROP-1108: the area is named only in the title, while `location`
  // holds a street address that resolves to a same-named colony in
  // another part of the city.
  const koramangalaRow = {
    title: 'Residential House in Koramangala 7th phase, opposite to the park',
    location:
      'Plot 27, 20th Main, Phase VIII, KHB Colony, Bangalore, Karnataka',
    sublocality: 'KHB Colony',
    locality_canonical: null,
    project: null,
  };

  it('matches a locality named only in the title', () => {
    expect(rowMatchesLocality(koramangalaRow, 'Koramangala')).toBe(true);
  });

  it('still matches on the other locality fields', () => {
    expect(
      rowMatchesLocality({ sublocality: 'HSR Layout' }, 'HSR Layout')
    ).toBe(true);
    expect(
      rowMatchesLocality({ location: 'Surya City, Chandapura' }, 'Suryanagar')
    ).toBe(true);
    expect(
      rowMatchesLocality({ project: 'Prestige Falcon City' }, 'Falcon City')
    ).toBe(true);
  });

  it('[INB-015] reads "KHB" as a housing-board designator, not a place', () => {
    expect(
      rowMatchesLocality(
        { sublocality: 'Suryanagar phase 1' },
        'KHB Suryanagar Phase'
      )
    ).toBe(true);
    expect(
      rowMatchesLocality(
        { location: 'Surya city phase 3, Bangalore' },
        'KHB Suryanagar Phase'
      )
    ).toBe(true);
    expect(rowMatchesLocality(koramangalaRow, 'KHB Suryanagar Phase')).toBe(
      false
    );
  });

  it('does not match an unrelated locality', () => {
    expect(rowMatchesLocality(koramangalaRow, 'Whitefield')).toBe(false);
    expect(
      rowMatchesLocality({ title: null, location: null }, 'Koramangala')
    ).toBe(false);
  });
});

describe('rowMatchesBengaluruZone', () => {
  it('[INB-003] expands broad Bengaluru zones into their member localities', () => {
    expect(
      rowMatchesBengaluruZone({ sublocality: 'JP Nagar' }, 'South Bangalore')
    ).toBe(true);
    expect(
      rowMatchesBengaluruZone({ sublocality: 'HSR Layout' }, 'South Bengaluru')
    ).toBe(true);
    expect(
      rowMatchesBengaluruZone({ sublocality: 'Whitefield' }, 'East Bangalore')
    ).toBe(true);
    expect(
      rowMatchesBengaluruZone({ sublocality: 'Yelahanka' }, 'North Bengaluru')
    ).toBe(true);
  });

  it('matches established Bengaluru business districts', () => {
    expect(rowMatchesBengaluruZone({ sublocality: 'MG Road' }, 'CBD')).toBe(
      true
    );
    expect(rowMatchesBengaluruZone({ sublocality: 'Bellandur' }, 'ORR')).toBe(
      true
    );
    expect(
      rowMatchesBengaluruZone({ sublocality: 'Whitefield' }, 'PBD East')
    ).toBe(true);
    expect(
      rowMatchesBengaluruZone({ sublocality: 'Electronic City' }, 'PBD South')
    ).toBe(true);
    expect(
      rowMatchesBengaluruZone({ sublocality: 'Devanahalli' }, 'PBD North')
    ).toBe(true);
  });

  it('does not leak a locality into unrelated zones', () => {
    expect(
      rowMatchesBengaluruZone({ sublocality: 'Whitefield' }, 'West Bangalore')
    ).toBe(false);
  });

  it('[INB-003] does not read a short locality name inside a longer one', () => {
    for (const halli of [
      'Bommanahalli',
      'Uttarahalli',
      'Dasarahalli',
      'Nayandahalli',
      'Bilekahalli',
    ]) {
      expect(
        rowMatchesBengaluruZone({ sublocality: halli }, 'East Bengaluru')
      ).toBe(false);
      expect(rowMatchesBengaluruZone({ sublocality: halli }, 'SBD')).toBe(
        false
      );
    }
    expect(
      rowMatchesBengaluruZone(
        { sublocality: 'Bommanahalli' },
        'South-East Bengaluru'
      )
    ).toBe(true);
    expect(
      rowMatchesBengaluruZone(
        { location: 'HAL 2nd Stage, Bengaluru' },
        'East Bengaluru'
      )
    ).toBe(true);
    expect(
      rowMatchesBengaluruZone({ title: '2 BHK flat near HAL' }, 'SBD')
    ).toBe(true);
  });

  it('[INB-003] keeps a locality inside its own zone under another ending', () => {
    expect(
      rowMatchesBengaluruZone(
        { sublocality: 'Sarjapura' },
        'South-East Bengaluru'
      )
    ).toBe(true);
    expect(
      rowMatchesBengaluruZone({ sublocality: 'Vijayanagar' }, 'South Bengaluru')
    ).toBe(false);
    expect(
      rowMatchesBengaluruZone({ sublocality: 'Vijayanagar' }, 'West Bengaluru')
    ).toBe(true);
  });

  it('[INB-003] does not read a nagar into a landmark that shares its name', () => {
    const address = 'R V Road, Adjacent to Vijaya College, Jayanagar 2nd Block';
    expect(textContainsLocality(address, 'Vijayanagar')).toBe(false);
    expect(textContainsLocality(address, 'Vijaya Nagar')).toBe(false);
    expect(textNamesLocality(address, 'Vijayanagar')).toBe(false);
    expect(textNamesLocality('near Vijay College', 'Vijayanagar')).toBe(false);
    expect(textNamesLocality('Ashoka Pillar', 'Ashok Nagar')).toBe(false);
    expect(textContainsLocality(address, 'Jayanagar')).toBe(true);
    expect(
      rowMatchesBengaluruZone({ location: address }, 'West Bengaluru')
    ).toBe(false);
    expect(
      rowMatchesBengaluruZone({ location: address }, 'South Bengaluru')
    ).toBe(true);

    for (const inside of [
      'Vijaya College Road, Vijaya Nagar',
      'Vijayanagar Hospital',
      'Vijaya Nagar College',
      'Vijaya, College Road',
    ]) {
      expect(textContainsLocality(inside, 'Vijayanagar')).toBe(true);
    }
    expect(textContainsLocality('HSR Club Road', 'HSR Layout')).toBe(true);
    expect(textContainsLocality('Koramangala Park', 'Koramangala')).toBe(true);
  });

  it('[INB-003] keeps Vijaya Bank Layout out of the zone Vijayanagar is in', () => {
    expect(
      rowMatchesBengaluruZone(
        { sublocality: 'Vijaya Bank Layout' },
        'West Bengaluru'
      )
    ).toBe(false);
    expect(
      rowMatchesBengaluruZone({ sublocality: 'Vijaya Nagar' }, 'West Bengaluru')
    ).toBe(true);
    expect(
      rowMatchesBengaluruZone(
        { sublocality: 'Vijaya Bank Layout' },
        'South Bengaluru'
      )
    ).toBe(true);
    expect(
      rowMatchesBengaluruZone(
        { sublocality: 'Vijaya Nagar' },
        'South Bengaluru'
      )
    ).toBe(false);
  });

  it('does not apply Bengaluru zones to another city with the same locality name', () => {
    expect(
      rowMatchesBengaluruZone(
        { city: 'Chennai', sublocality: 'MG Road' },
        'CBD'
      )
    ).toBe(false);
  });
});

describe('textNamesLocality', () => {
  it('[INB-004] reads a locality fused into one word as the name typed in two', () => {
    expect(textNamesLocality('Vijayanbank layout', 'Vijaya Bank Layout')).toBe(
      true
    );
    expect(
      textNamesLocality(
        'Bannerghatta road, Vijayanbank layout, Bangalore, Karnataka',
        'Vijaya Bank Layout'
      )
    ).toBe(true);
    expect(textNamesLocality('Vijaya Bank Layout', 'Vijayanbank layout')).toBe(
      true
    );
  });

  it('[INB-004] forgives one slipped character per stem', () => {
    expect(
      textNamesLocality('near Vijay Bank layout', 'Vijaya Bank Layout')
    ).toBe(true);
    expect(textNamesLocality('Kormangala East, Bengaluru', 'Koramangala')).toBe(
      true
    );
    expect(textNamesLocality('Vijayanbank layout', 'Vijayabank Layout')).toBe(
      true
    );
  });

  it('[INB-004] does not read a name into a longer one that shares its stem', () => {
    expect(textNamesLocality('Vijaya Bank Layout', 'Vijayanagar')).toBe(false);
    expect(textNamesLocality('Vijayanbank layout', 'Vijayanagar')).toBe(false);
    expect(textNamesLocality('Vijay Bank Layout', 'Vijay Nagar')).toBe(false);
    expect(textNamesLocality('Vijay Nagar, Bengaluru', 'Vijayanagar')).toBe(
      true
    );
    expect(textNamesLocality('HSR Teachers Colony', 'HSR Layout')).toBe(true);
    expect(textNamesLocality('Koramangala East', 'Koramangala J Block')).toBe(
      true
    );
  });

  it('forgives one transposed pair', () => {
    expect(textNamesLocality('Whitefeild, Bengaluru', 'Whitefield')).toBe(true);
    expect(textNamesLocality('Marathahalli', 'Marathhaalli')).toBe(true);
  });

  it('keeps short stems exact so one slip cannot cross localities', () => {
    expect(textNamesLocality('HBR Layout', 'HSR Layout')).toBe(false);
    expect(textNamesLocality('JC Nagar', 'JP Nagar')).toBe(false);
  });

  it('does not equate different places that happen to be close in spelling length', () => {
    expect(textNamesLocality('Bellandur', 'Bilekahalli')).toBe(false);
    expect(textNamesLocality('Hebbal', 'Hennur')).toBe(false);
    expect(textNamesLocality('Bommasandra', 'Bommanahalli')).toBe(false);
  });
});

describe('localityLabelsMatch', () => {
  it('matches whichever label is the longer form', () => {
    expect(localityLabelsMatch('Koramangala', 'Koramangala 1st Block')).toBe(
      true
    );
    expect(localityLabelsMatch('Koramangala 1st Block', 'Koramangala')).toBe(
      true
    );
    expect(localityLabelsMatch('Domlur', 'Domluru')).toBe(true);
    expect(localityLabelsMatch('BTM Layout', 'HSR Layout')).toBe(false);
  });
});

describe('localityRowPrefilter', () => {
  const admits = (
    filter: string,
    row: Partial<Record<string, string>>
  ): boolean =>
    Object.entries(row).some(([field, value]) => {
      const probes = [
        ...filter.matchAll(new RegExp(`${field}\\.ilike\\."%([^%]*)%"`, 'g')),
      ].map((m) => m[1]);
      return (
        probes.length > 0 &&
        probes.every((probe) => !!value?.toLowerCase().includes(probe))
      );
    });

  it('[INB-015] probes every row rowMatchesLocality accepts', () => {
    const rows = [
      { sublocality: 'Suryanagar phase 1' },
      { location: 'Surya city phase 3, Bangalore' },
      { title: 'Plot in KHB Suryanagar Phase 2' },
      { project: 'Electronics City Phase 1' },
      { location: 'Vijaya Bank Layout, Bannerghatta Road' },
      { title: 'Villa in Vijayabank layout' },
      { sublocality: 'Vijaya Nagar' },
    ];
    for (const label of [
      'KHB Suryanagar Phase',
      'Electronic City',
      'Vijaya Bank Layout',
    ]) {
      const filter = localityRowPrefilter(label)!;
      for (const row of rows.filter((r) => rowMatchesLocality(r, label))) {
        expect(admits(filter, row)).toBe(true);
      }
    }
    expect(localityRowPrefilter('  ')).toBeNull();
  });

  it('[INB-015] requires every stem of a multi-stem area in one field', () => {
    const filter = localityRowPrefilter('Vijaya Bank Layout')!;
    expect(filter).toContain(
      'and(sublocality.ilike."%vijaya%",sublocality.ilike."%bank%")'
    );
    expect(admits(filter, { sublocality: 'Vijaya Nagar' })).toBe(false);
    expect(
      admits(filter, { location: 'Vijaya Bank Layout, Bannerghatta Road' })
    ).toBe(true);
  });
});

describe('parentLocalityLabel', () => {
  it('[CNV-004] names the locality a phase, stage or block belongs to', () => {
    expect(parentLocalityLabel('JP Nagar 4th Phase')).toBe('JP Nagar');
    expect(parentLocalityLabel('Koramangala 1st Block')).toBe('Koramangala');
    expect(parentLocalityLabel('Electronic City Phase 1')).toBe(
      'Electronic City'
    );
    expect(parentLocalityLabel('HSR Layout, Sector 2')).toBe('HSR Layout');
    expect(parentLocalityLabel('Whitefield')).toBeNull();
    expect(parentLocalityLabel('4th Phase')).toBeNull();
  });
});
