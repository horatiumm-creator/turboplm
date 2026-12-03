/**
 * Duplicate candidates — the shortlist of parts that are probably the same thing.
 *
 * What this file holds, each asserted against the specific wrong answer somebody would act on:
 *
 *  1. THE PATH RESOLVES HERE. `GET /parts/:id` is a matching route for `/parts/duplicates`, so
 *     the mount order in src/index.ts is the only thing keeping this endpoint reachable. The
 *     first test is what fails if somebody reorders the mounts.
 *  2. EACH SIGNAL FIRES ON ITS OWN EVIDENCE AND NOTHING ELSE'S. Every signal test builds
 *     exactly the data that should trigger it and asserts the other three report zero groups.
 *  3. THERE IS NO FUZZY NAME MATCHING. Names match exactly after normalisation and not one
 *     character further. A test that expected two similar names to group would be asserting a
 *     feature that deliberately does not exist.
 *  4. `score` IS A SELECTION, NEVER A SUM. Two weak signals must not out-rank, or survive a
 *     filter that excludes, a genuine same-MPN duplicate.
 *  5. THE HONEST LIMITS ARE ON THE WIRE. No merge action anywhere in the product; what the
 *     detection cannot see; the caps counted and stated rather than silently truncating; the
 *     sort inputs published instead of a composite score.
 *  6. ACCESS NEVER CHANGES THE ANSWER "THERE ARE DUPLICATES". A restricted part is counted and
 *     stripped, never dropped, and a group the caller may read nothing of is still counted.
 *
 * Fixtures are written straight to the database: this is a register over the part master as it
 * is, and a test about it must not first have to satisfy the rules of the part, AML and
 * attribute endpoints. Nothing in the database prevents any of these duplicates from existing
 * — see 'nothing in the database stops the duplicate being created' below — so the rules here
 * live in this endpoint's SQL and in nothing else.
 */
import { describe, expect, it } from 'vitest';
import { AclPermission, PartCategory, Role } from '@prisma/client';
import { Client, app, createAndLogin, createUser, login, request } from './helpers/api';
import { prisma } from './helpers/db';
import { addBomLine, createPart } from './helpers/factories';

// ---------------------------------------------------------------------------
// Response shapes
// ---------------------------------------------------------------------------

/** A part in a group, readable or stripped. One shape so a test can read either. */
interface PartRefBody {
  id: number | null;
  partNumber: string;
  name: string;
  description?: string | null;
  category?: string;
  uom?: string;
  createdAt?: string;
  redacted?: true;
}

interface SignalBody {
  signal: string;
  strength: number;
  matches: number;
  examples: string[];
  redactedMatches: number;
  meaning: string;
}

interface GroupBody {
  parts: PartRefBody[];
  partCount: number;
  redactedParts: number;
  signals: SignalBody[];
  strongestSignal: string;
  score: number;
  sortKey: { score: number; signalCount: number; partCount: number; lowestVisiblePartId: number };
}

interface ReportBody {
  asOf: string;
  items: GroupBody[];
  total: number;
  page: number;
  pageSize: number;
  truncated: boolean;
  counts: {
    groups: number;
    groupsBySignal: Record<string, number>;
    matchesBySignal: Record<string, number>;
    matchesScanned: number;
    matchesWithinCap: number;
    overBroadMatches: number;
    overLargeGroups: number;
    belowMinScore: number;
    fullyRestrictedGroups: number;
  };
  signalStrength: Record<string, number>;
  ordering: string[];
  notes: string[];
}

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

let seq = 0;

async function createManufacturer(name?: string) {
  seq += 1;
  return prisma.manufacturer.create({
    data: { name: name ?? `Maker ${seq}` },
    select: { id: true, name: true },
  });
}

/** One AML row. Written directly: the register reads the part master, not the import rules. */
async function addAmlRow(options: { partId: number; manufacturerId: number; mpn: string }) {
  return prisma.manufacturerPart.create({
    data: { partId: options.partId, manufacturerId: options.manufacturerId, mpn: options.mpn },
    select: { id: true, mpn: true },
  });
}

async function createAttributeDef(options: { category: PartCategory; name: string }) {
  seq += 1;
  return prisma.attributeDef.create({
    data: {
      category: options.category,
      name: `${options.name}_${seq}`,
      label: options.name,
    },
    select: { id: true },
  });
}

async function setAttribute(options: { partId: number; attributeDefId: number; value: string }) {
  return prisma.partAttributeValue.create({
    data: {
      partId: options.partId,
      attributeDefId: options.attributeDefId,
      value: options.value,
    },
  });
}

/** The first grant is what restricts an item at all (lib/acl.ts invariant 1). */
async function restrictPartTo(partId: number, userIds: number[], grantedById: number) {
  for (const userId of userIds) {
    await prisma.partAcl.create({
      data: { partId, userId, permission: AclPermission.READ, grantedById },
    });
  }
}

async function report(client: Client, query = ''): Promise<ReportBody> {
  const res = await client.get(`/api/parts/duplicates${query}`);
  if (res.status !== 200) {
    throw new Error(`duplicates read failed: ${res.status} ${JSON.stringify(res.body)}`);
  }
  return res.body as ReportBody;
}

/** The notes as one string with runs of whitespace collapsed, so a regex can span a wrap. */
function notesOf(body: ReportBody): string {
  return body.notes.join(' ').replace(/\s+/g, ' ');
}

const NO_SIGNALS = {
  SAME_MPN: 0,
  SAME_MPN_OTHER_MANUFACTURER: 0,
  SAME_NAME: 0,
  SAME_CATEGORY_AND_ATTRIBUTES: 0,
};

/**
 * Two groups of known strength that share nothing, so they cannot chain:
 *  - `strong`: one MPN under two manufacturers — SAME_MPN_OTHER_MANUFACTURER alone, score 3.
 *  - `weak`: one normalised name plus one identical attribute value — SAME_NAME and
 *    SAME_CATEGORY_AND_ATTRIBUTES, score 2, and 3 if anybody ever added them up.
 */
async function strongAndWeakGroups(client: Client) {
  const makerOne = await createManufacturer();
  const makerTwo = await createManufacturer();
  const strongA = await createPart({ createdById: client.id, name: 'Inductor, 4u7 shielded' });
  const strongB = await createPart({ createdById: client.id, name: 'Choke 4.7 micro henry' });
  await addAmlRow({ partId: strongA.id, manufacturerId: makerOne.id, mpn: 'XFL4020-472' });
  await addAmlRow({ partId: strongB.id, manufacturerId: makerTwo.id, mpn: 'XFL4020-472' });

  const pkg = await createAttributeDef({ category: PartCategory.ELECTRICAL, name: 'package' });
  const weakA = await createPart({
    createdById: client.id,
    category: PartCategory.ELECTRICAL,
    name: 'Res 10k 1%',
  });
  const weakB = await createPart({
    createdById: client.id,
    category: PartCategory.ELECTRICAL,
    name: 'res-10k-1%',
  });
  await setAttribute({ partId: weakA.id, attributeDefId: pkg.id, value: '0603' });
  await setAttribute({ partId: weakB.id, attributeDefId: pkg.id, value: '0603' });

  return { strongA, strongB, weakA, weakB };
}

// ---------------------------------------------------------------------------
// 1. The path resolves to this handler
// ---------------------------------------------------------------------------

describe('the shortlist is reachable, because this router is mounted ahead of parts', () => {
  it('answers GET /parts/duplicates with the report and not with 400 Invalid id', async () => {
    const client = await createAndLogin({ role: Role.ENGINEER });

    const res = await client.get('/api/parts/duplicates');
    /*
     * Mounted after partsRouter, `GET /parts/:id` matches this path first and Express takes
     * the first match: every request here would be answered by `idParam('duplicates')` with
     * 400 Invalid id. That is the failure this assertion exists to catch, and it is only
     * visible as a status code — the mount order is enforced by nothing but src/index.ts.
     */
    expect(res.status).toBe(200);
    expect(res.body.error).toBeUndefined();
    expect(res.body).toHaveProperty('signalStrength');
    expect(res.body).toHaveProperty('ordering');
    expect(res.body).toHaveProperty('notes');

    // And the route that would have swallowed it is still there, still answering that way —
    // so the test above is proving the order, not the absence of `GET /parts/:id`.
    const swallowed = await client.get('/api/parts/not-a-number');
    expect(swallowed.status).toBe(400);
    expect(swallowed.body.error).toMatch(/invalid id/i);
  });

  it('requires a session', async () => {
    const res = await request(app).get('/api/parts/duplicates');
    expect(res.status).toBe(401);
  });

  it('reports an empty part master as empty, with the standing notes and no conditional ones', async () => {
    const client = await createAndLogin({ role: Role.ENGINEER });

    const body = await report(client);
    expect(body.total).toBe(0);
    expect(body.items).toEqual([]);
    expect(body.counts.groups).toBe(0);
    expect(body.counts.groupsBySignal).toEqual(NO_SIGNALS);
    expect(body.truncated).toBe(false);
    // Exactly the five standing notes. Every other note on this response describes something
    // that happened — a cap that bit, a filter that excluded, a group behind a wall — so a
    // sixth note here would mean one of them is being stated when it did not happen.
    expect(body.notes).toHaveLength(5);
  });
});

// ---------------------------------------------------------------------------
// 2. Signal one: the same MPN from the same manufacturer
// ---------------------------------------------------------------------------

describe('same manufacturer part number, same manufacturer — the strongest signal', () => {
  it('groups two internal parts and fires nothing else', async () => {
    const client = await createAndLogin({ role: Role.ENGINEER });
    const maker = await createManufacturer();
    const first = await createPart({ createdById: client.id, name: 'Resistor 10k, house A' });
    const second = await createPart({ createdById: client.id, name: 'Chip resistor B stock' });
    await addAmlRow({ partId: first.id, manufacturerId: maker.id, mpn: 'RC0603FR-0710KL' });
    await addAmlRow({ partId: second.id, manufacturerId: maker.id, mpn: 'RC0603FR-0710KL' });

    const body = await report(client);
    expect(body.total).toBe(1);
    const [group] = body.items;
    expect(group.parts.map((part) => part.id)).toEqual([first.id, second.id]);
    expect(group.partCount).toBe(2);
    expect(group.redactedParts).toBe(0);
    expect(group.strongestSignal).toBe('SAME_MPN');
    expect(group.score).toBe(4);
    expect(group.signals).toHaveLength(1);
    expect(group.signals[0]).toMatchObject({
      signal: 'SAME_MPN',
      strength: 4,
      matches: 1,
      redactedMatches: 0,
    });
    // The published label is the MPN as the comparison saw it: lower-cased and trimmed, the
    // same key the catalog importer uses to decide two MPNs are the same MPN.
    expect(group.signals[0].examples).toEqual(['rc0603fr-0710kl']);
    expect(group.signals[0].meaning).toMatch(/nearly always one physical part entered twice/i);
    /*
     * The other three fired on nothing. One manufacturer means the cross-manufacturer signal
     * cannot fire at all (it needs two), the names differ, and neither part carries an
     * attribute value. A broken version that reported the same pair under several signals
     * would show up here rather than in a score somebody has to reverse-engineer.
     */
    expect(body.counts.groupsBySignal).toEqual({ ...NO_SIGNALS, SAME_MPN: 1 });
    expect(body.counts.matchesBySignal).toEqual({ ...NO_SIGNALS, SAME_MPN: 1 });
  });

  it('compares MPNs case-insensitively and trimmed, like the catalog importer', async () => {
    const client = await createAndLogin({ role: Role.ENGINEER });
    const maker = await createManufacturer();
    const first = await createPart({ createdById: client.id, name: 'Bearing, flanged' });
    const second = await createPart({ createdById: client.id, name: 'Flange bearing spare' });
    await addAmlRow({ partId: first.id, manufacturerId: maker.id, mpn: 'kfl08-z' });
    await addAmlRow({ partId: second.id, manufacturerId: maker.id, mpn: '  KFL08-Z ' });

    const body = await report(client);
    // Two spellings of one catalogue number are one catalogue number. Comparing them raw
    // would miss precisely the sloppy data entry this register exists to find.
    expect(body.total).toBe(1);
    expect(body.items[0].signals[0].examples).toEqual(['kfl08-z']);
  });

  it('does not treat a blank MPN as a shared value', async () => {
    const client = await createAndLogin({ role: Role.ENGINEER });
    const maker = await createManufacturer();
    const first = await createPart({ createdById: client.id, name: 'Washer, nylon' });
    const second = await createPart({ createdById: client.id, name: 'Spacer, nylon' });
    await addAmlRow({ partId: first.id, manufacturerId: maker.id, mpn: '' });
    await addAmlRow({ partId: second.id, manufacturerId: maker.id, mpn: '   ' });

    const body = await report(client);
    // An empty cell is not a value. Without the `btrim(mpn) <> ''` guard every part whose AML
    // row was created without a number would collide into one group with every other, and the
    // register's first screen would be a list of parts that have nothing in common.
    expect(body.total).toBe(0);
    expect(body.counts.matchesBySignal).toEqual(NO_SIGNALS);
  });

  it('never reports a part as a duplicate of itself', async () => {
    const client = await createAndLogin({ role: Role.ENGINEER });
    const makerOne = await createManufacturer();
    const makerTwo = await createManufacturer();
    const part = await createPart({ createdById: client.id, name: 'Dual-sourced connector' });
    // One part, one MPN, two manufacturers — an ordinary second source, not a duplicate.
    await addAmlRow({ partId: part.id, manufacturerId: makerOne.id, mpn: 'DF13-4P' });
    await addAmlRow({ partId: part.id, manufacturerId: makerTwo.id, mpn: 'DF13-4P' });

    const body = await report(client);
    // Both MPN signals count DISTINCT parts, not rows. Counting rows would report this part
    // against itself, and the first thing a reader would learn is not to trust the list.
    expect(body.total).toBe(0);
    expect(body.counts.matchesBySignal).toEqual(NO_SIGNALS);
  });

  it('nothing in the database stops the duplicate being created, which is why this exists', async () => {
    const client = await createAndLogin({ role: Role.ENGINEER });
    const maker = await createManufacturer();
    /*
     * These four writes all succeed, and that is the assertion. `Part` has no unique
     * constraint on `name`, and `ManufacturerPart` is unique only per
     * (org, part, manufacturer, mpn) — so one manufacturer's part number spread across two
     * internal parts, under the same name, is a perfectly legal row set.
     *
     * So the rule "these are probably one part" is enforced nowhere in the schema. It exists
     * only in this endpoint's SQL, which makes this suite the only thing holding it.
     */
    const first = await createPart({ createdById: client.id, name: 'Shoulder screw M4' });
    const second = await createPart({ createdById: client.id, name: 'Shoulder screw M4' });
    await addAmlRow({ partId: first.id, manufacturerId: maker.id, mpn: 'SSB4-10' });
    await addAmlRow({ partId: second.id, manufacturerId: maker.id, mpn: 'SSB4-10' });

    const body = await report(client);
    expect(body.total).toBe(1);
    expect(body.items[0].signals.map((signal) => signal.signal)).toEqual([
      'SAME_MPN',
      'SAME_NAME',
    ]);
  });
});

// ---------------------------------------------------------------------------
// 3. Signal two: the same MPN under a different manufacturer
// ---------------------------------------------------------------------------

describe('same manufacturer part number, different manufacturer — reported, and weaker', () => {
  it('reports the pair at strength 3 and not as a same-MPN duplicate', async () => {
    const client = await createAndLogin({ role: Role.ENGINEER });
    const makerOne = await createManufacturer();
    const makerTwo = await createManufacturer();
    const first = await createPart({ createdById: client.id, name: 'Op-amp, dual' });
    const second = await createPart({ createdById: client.id, name: 'Amplifier IC spare' });
    await addAmlRow({ partId: first.id, manufacturerId: makerOne.id, mpn: 'LM358' });
    await addAmlRow({ partId: second.id, manufacturerId: makerTwo.id, mpn: 'LM358' });

    const body = await report(client);
    expect(body.total).toBe(1);
    const [group] = body.items;
    // Reported — a shared part number across two catalogues is worth a human look.
    expect(group.strongestSignal).toBe('SAME_MPN_OTHER_MANUFACTURER');
    expect(group.signals).toHaveLength(1);
    expect(group.signals[0].examples).toEqual(['lm358']);
    // And reported as the WEAKER claim, because manufacturer part numbers are not globally
    // unique: two unrelated catalogues can use one string. Scoring this the same as a
    // same-manufacturer match would push coincidences up beside near-proof.
    expect(group.score).toBe(3);
    expect(body.signalStrength.SAME_MPN_OTHER_MANUFACTURER).toBe(3);
    expect(body.signalStrength.SAME_MPN).toBe(4);
    expect(group.signals[0].meaning).toMatch(/not globally unique/i);
    expect(group.signals[0].meaning).toMatch(/coincidence/i);
    expect(body.counts.groupsBySignal).toEqual({
      ...NO_SIGNALS,
      SAME_MPN_OTHER_MANUFACTURER: 1,
    });
  });

  it('reports both MPN signals separately on one group, scored on the stronger', async () => {
    const client = await createAndLogin({ role: Role.ENGINEER });
    const makerOne = await createManufacturer();
    const makerTwo = await createManufacturer();
    const houseA = await createPart({ createdById: client.id, name: 'Diode, schottky A' });
    const houseB = await createPart({ createdById: client.id, name: 'Rectifier B' });
    const otherCatalogue = await createPart({ createdById: client.id, name: 'Imported diode C' });
    await addAmlRow({ partId: houseA.id, manufacturerId: makerOne.id, mpn: 'SS14' });
    await addAmlRow({ partId: houseB.id, manufacturerId: makerOne.id, mpn: 'SS14' });
    await addAmlRow({ partId: otherCatalogue.id, manufacturerId: makerTwo.id, mpn: 'SS14' });

    const body = await report(client);
    expect(body.total).toBe(1);
    const [group] = body.items;
    expect(group.partCount).toBe(3);
    // Two independent signals fired, and each is named with its own strength and its own
    // sentence. `score` is 4 — the strength of the strongest, a selection. Were it a sum it
    // would read 7, a number that is off the published scale entirely and that nobody could
    // compare against another group.
    expect(group.signals.map((signal) => signal.signal)).toEqual([
      'SAME_MPN',
      'SAME_MPN_OTHER_MANUFACTURER',
    ]);
    expect(group.score).toBe(4);
    expect(group.sortKey.signalCount).toBe(2);
    expect(group.signals.map((signal) => signal.strength)).toEqual([4, 3]);
  });
});

// ---------------------------------------------------------------------------
// 4. Signal three: the same name after normalisation, and nothing fuzzier
// ---------------------------------------------------------------------------

describe('same name after normalisation — exactly, never approximately', () => {
  it('fires on an exact normalised match across case, spacing and punctuation', async () => {
    const client = await createAndLogin({ role: Role.ENGINEER });
    const first = await createPart({ createdById: client.id, name: 'M3 x 8 SHCS' });
    const second = await createPart({ createdById: client.id, name: '  m3--x--8  shcs!!  ' });

    const body = await report(client);
    expect(body.total).toBe(1);
    const [group] = body.items;
    expect(group.parts.map((part) => part.id)).toEqual([first.id, second.id]);
    expect(group.strongestSignal).toBe('SAME_NAME');
    expect(group.score).toBe(2);
    // The label is the normalised form, which is what actually matched. Publishing one of the
    // two original names would make the claim unverifiable from the row.
    expect(group.signals[0].examples).toEqual(['m3 x 8 shcs']);
    expect(group.signals[0].meaning).toMatch(/Nothing fuzzier than that was compared/i);
    expect(body.counts.groupsBySignal).toEqual({ ...NO_SIGNALS, SAME_NAME: 1 });
  });

  it('does not fire on two merely similar names', async () => {
    const client = await createAndLogin({ role: Role.ENGINEER });
    await createPart({ createdById: client.id, name: 'Bracket, left' });
    await createPart({ createdById: client.id, name: 'Bracket, left side' });
    await createPart({ createdById: client.id, name: 'M3x8 SHCS' });
    await createPart({ createdById: client.id, name: 'M3x9 SHCS' });

    const body = await report(client);
    /*
     * There is deliberately no edit-distance scoring, so neither pair matches: 'bracket left'
     * is not 'bracket left side', and one character of difference is a difference. A test that
     * expected these to group would be asserting a feature that does not exist — and the
     * reason it does not is that a threshold nobody in the organisation can explain produces a
     * list that is argued with once and then ignored.
     */
    expect(body.total).toBe(0);
    expect(body.counts.matchesBySignal.SAME_NAME).toBe(0);
    expect(notesOf(body)).toMatch(/no fuzzy distance scoring/i);
    expect(notesOf(body)).toMatch(/two names that differ by a character do not match/i);
  });

  it('does not compare two identical names that normalise to nothing', async () => {
    const client = await createAndLogin({ role: Role.ENGINEER });
    await createPart({ createdById: client.id, name: '###' });
    await createPart({ createdById: client.id, name: '###' });

    const body = await report(client);
    /*
     * Identical names, and still not reported. Only a-z and 0-9 survive normalisation, so both
     * of these reduce to the empty string, and the empty string is excluded.
     *
     * The guard is in the SQL and nowhere else. Without it every part named only in a
     * non-Latin script would normalise to '' and collide into one enormous group — which, past
     * the breadth cap, would silently take the name signal out of service for everybody. The
     * response says as much in words, because the absence is otherwise unexplainable.
     */
    expect(body.total).toBe(0);
    expect(body.counts.matchesBySignal.SAME_NAME).toBe(0);
    expect(notesOf(body)).toMatch(/a name with none of them is not compared at all/i);
  });
});

// ---------------------------------------------------------------------------
// 5. Signal four: the same category and matching attribute values
// ---------------------------------------------------------------------------

describe('same category and every shared attribute value equal — the weakest signal', () => {
  it('fires on the same definitions with the same values, not on a partial overlap', async () => {
    const client = await createAndLogin({ role: Role.ENGINEER });
    const resistance = await createAttributeDef({
      category: PartCategory.ELECTRICAL,
      name: 'resistance',
    });
    const tolerance = await createAttributeDef({
      category: PartCategory.ELECTRICAL,
      name: 'tolerance',
    });
    const electrical = { createdById: client.id, category: PartCategory.ELECTRICAL };
    const first = await createPart({ ...electrical, name: 'Resistor one' });
    const second = await createPart({ ...electrical, name: 'Resistor two' });
    const partial = await createPart({ ...electrical, name: 'Resistor three' });
    const differing = await createPart({ ...electrical, name: 'Resistor four' });

    for (const part of [first, second, differing]) {
      await setAttribute({ partId: part.id, attributeDefId: resistance.id, value: '10k' });
    }
    await setAttribute({ partId: partial.id, attributeDefId: resistance.id, value: '10k' });
    await setAttribute({ partId: first.id, attributeDefId: tolerance.id, value: '1%' });
    await setAttribute({ partId: second.id, attributeDefId: tolerance.id, value: '1%' });
    await setAttribute({ partId: differing.id, attributeDefId: tolerance.id, value: '5%' });

    const body = await report(client);
    expect(body.total).toBe(1);
    const [group] = body.items;
    expect(group.parts.map((part) => part.id)).toEqual([first.id, second.id]);
    expect(group.strongestSignal).toBe('SAME_CATEGORY_AND_ATTRIBUTES');
    expect(group.score).toBe(1);
    // The label states the category and how many values were compared, because "these share
    // their attributes" means nothing without knowing how many anybody filled in.
    expect(group.signals[0].examples).toEqual(['ELECTRICAL, all 2 attribute values equal']);
    expect(group.signals[0].meaning).toMatch(/weakest signal/i);
    /*
     * The comparison is "the same definitions with the same values", not "the same number of
     * values": the part carrying only the resistance is not in the group even though every
     * value it has matches, and the part whose tolerance differs is not in it either. A
     * fingerprint over values alone, or a count of matching values, would have pulled both in.
     */
    expect(group.partCount).toBe(2);
    const json = JSON.stringify(body.items);
    expect(json).not.toContain(`"id":${partial.id},`);
    expect(json).not.toContain(`"id":${differing.id},`);
    expect(body.counts.groupsBySignal).toEqual({
      ...NO_SIGNALS,
      SAME_CATEGORY_AND_ATTRIBUTES: 1,
    });
  });

  it('compares values exactly after trimming, and does not treat a blank as a value', async () => {
    const client = await createAndLogin({ role: Role.ENGINEER });
    const finish = await createAttributeDef({
      category: PartCategory.ELECTRICAL,
      name: 'finish',
    });
    const electrical = { createdById: client.id, category: PartCategory.ELECTRICAL };
    const upper = await createPart({ ...electrical, name: 'Cased part one' });
    const lower = await createPart({ ...electrical, name: 'Cased part two' });
    const padded = await createPart({ ...electrical, name: 'Padded part one' });
    const plain = await createPart({ ...electrical, name: 'Padded part two' });
    const blankA = await createPart({ ...electrical, name: 'Blank part one' });
    const blankB = await createPart({ ...electrical, name: 'Blank part two' });

    await setAttribute({ partId: upper.id, attributeDefId: finish.id, value: 'Black' });
    await setAttribute({ partId: lower.id, attributeDefId: finish.id, value: 'black' });
    await setAttribute({ partId: padded.id, attributeDefId: finish.id, value: '  0603  ' });
    await setAttribute({ partId: plain.id, attributeDefId: finish.id, value: '0603' });
    await setAttribute({ partId: blankA.id, attributeDefId: finish.id, value: '   ' });
    await setAttribute({ partId: blankB.id, attributeDefId: finish.id, value: '' });

    const body = await report(client);
    // Exactly one group, and it is the padded pair. Surrounding whitespace is an artefact of
    // data entry; 'Black' and 'black' may or may not be the same finish, and deciding that is
    // a judgement about this organisation's data that the endpoint deliberately refuses to
    // make. Two blanks are not a shared value at all — if they were, every part with an empty
    // cell would be a candidate duplicate of every other.
    expect(body.total).toBe(1);
    expect(body.items[0].parts.map((part) => part.id)).toEqual([padded.id, plain.id]);
  });

  it('separates two parts in different categories carrying the same value', async () => {
    const client = await createAndLogin({ role: Role.ENGINEER });
    const shared = await createAttributeDef({
      category: PartCategory.ELECTRICAL,
      name: 'rating',
    });
    const electrical = await createPart({
      createdById: client.id,
      category: PartCategory.ELECTRICAL,
      name: 'Electrical rated item',
    });
    const mechanical = await createPart({
      createdById: client.id,
      category: PartCategory.MECHANICAL,
      name: 'Mechanical rated item',
    });
    /*
     * One definition, one value, two parts — and nothing at the row level ties a value to a
     * part of the definition's own category, which is why these rows can be written at all.
     * The GROUP BY on the PART's category is the only thing separating them, and it has to be
     * there: a resistor and a bracket are not candidate duplicates because somebody entered
     * the same string on both.
     */
    await setAttribute({ partId: electrical.id, attributeDefId: shared.id, value: '50V' });
    await setAttribute({ partId: mechanical.id, attributeDefId: shared.id, value: '50V' });

    const body = await report(client);
    expect(body.total).toBe(0);
    expect(body.counts.matchesBySignal.SAME_CATEGORY_AND_ATTRIBUTES).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// 6. score is a selection, never a sum
// ---------------------------------------------------------------------------

describe('two weak signals never add up to a strong one', () => {
  it('ranks a single strong signal above two weak ones', async () => {
    const client = await createAndLogin({ role: Role.ENGINEER });
    const { strongA, weakA } = await strongAndWeakGroups(client);

    const body = await report(client);
    expect(body.total).toBe(2);
    const [first, second] = body.items;
    /*
     * The weak group fired two signals worth 2 and 1. Summed, it would score 3 — tying the
     * cross-manufacturer group on score and beating it on `signalCount`, the next sort key —
     * so a coincidence of name and one attribute value would sit at the top of the register
     * above a shared catalogue number. It scores 2 and sits below.
     */
    expect(first.score).toBe(3);
    expect(first.parts.map((part) => part.id)).toContain(strongA.id);
    expect(second.score).toBe(2);
    expect(second.sortKey.signalCount).toBe(2);
    expect(second.parts.map((part) => part.id)).toContain(weakA.id);
    expect(second.signals.map((signal) => signal.signal)).toEqual([
      'SAME_NAME',
      'SAME_CATEGORY_AND_ATTRIBUTES',
    ]);
  });

  it('excludes the two-weak-signal group at minScore=3 and counts what the filter hid', async () => {
    const client = await createAndLogin({ role: Role.ENGINEER });
    const { strongA, weakA } = await strongAndWeakGroups(client);

    const body = await report(client, '?minScore=3');
    // `minScore` filters on the strength of the strongest signal and on nothing else. A summed
    // score would have let the weak group through this filter, which is the same error as the
    // ranking one and harder to notice: the caller asked for near-proof and got a coincidence.
    expect(body.total).toBe(1);
    expect(body.items[0].parts.map((part) => part.id)).toContain(strongA.id);
    expect(JSON.stringify(body.items)).not.toContain(`"id":${weakA.id},`);
    // The filter cannot hide its own effect: what it excluded is counted and said in words.
    expect(body.counts.belowMinScore).toBe(1);
    expect(notesOf(body)).toMatch(/Only groups whose strongest signal is at least 3 are shown/i);
    expect(notesOf(body)).toMatch(/1 further group was found and excluded by that filter/i);
  });

  it('refuses a minScore off the published scale rather than clamping it', async () => {
    const client = await createAndLogin({ role: Role.ENGINEER });

    for (const value of ['0', '5', '-1', '2.5', 'abc']) {
      const res = await client.get(`/api/parts/duplicates?minScore=${encodeURIComponent(value)}`);
      expect(res.status, `minScore=${value}`).toBe(400);
      // The refusal states the scale, because a caller who passed 7 has misunderstood what the
      // parameter is and `Invalid minScore` would not tell them. Clamping instead would answer
      // with a different filter from the one asked for and nothing on the response to say so.
      expect(res.body.error).toMatch(/minScore must be a whole number from 1 to 4/);
      expect(res.body.error).toMatch(/same manufacturer part number/);
    }
  });
});

// ---------------------------------------------------------------------------
// 7. The ordering is published, not a composite score
// ---------------------------------------------------------------------------

describe('the sort inputs are published and the row carries them', () => {
  it('names the precedence and carries exactly those keys on every group', async () => {
    const client = await createAndLogin({ role: Role.ENGINEER });
    await strongAndWeakGroups(client);

    const body = await report(client);
    expect(body.ordering).toEqual(['score', 'signalCount', 'partCount', 'lowestVisiblePartId']);
    expect(body.signalStrength).toEqual({
      SAME_MPN: 4,
      SAME_MPN_OTHER_MANUFACTURER: 3,
      SAME_NAME: 2,
      SAME_CATEGORY_AND_ATTRIBUTES: 1,
    });
    for (const group of body.items) {
      // The published list and the keys on the row are the same set. A hidden fifth sort input
      // would make them disagree — which is how a row ends up somewhere no reader can explain.
      expect([...Object.keys(group.sortKey)].sort()).toEqual([...body.ordering].sort());
      expect(group.sortKey.score).toBe(group.score);
      expect(group.sortKey.signalCount).toBe(group.signals.length);
      expect(group.sortKey.partCount).toBe(group.partCount);
      // Strongest first, and `score` is that one's strength rather than anything derived.
      expect(group.strongestSignal).toBe(group.signals[0].signal);
      expect(group.score).toBe(group.signals[0].strength);
      expect(group.score).toBe(body.signalStrength[group.strongestSignal]);
    }
  });

  it('breaks ties on group size and then on the lowest readable part id', async () => {
    const client = await createAndLogin({ role: Role.ENGINEER });
    // Three groups, all on the name signal alone, so score and signalCount tie across them.
    for (let i = 0; i < 3; i += 1) {
      await createPart({ createdById: client.id, name: 'Alpha plate' });
    }
    const betaFirst = await createPart({ createdById: client.id, name: 'Beta plate' });
    await createPart({ createdById: client.id, name: 'Beta plate' });
    const gammaFirst = await createPart({ createdById: client.id, name: 'Gamma plate' });
    await createPart({ createdById: client.id, name: 'Gamma plate' });

    const body = await report(client);
    expect(body.total).toBe(3);
    expect(body.items.map((group) => group.score)).toEqual([2, 2, 2]);
    // A key shared by three parts is a bigger problem than one shared by two, so size breaks
    // the tie; then the lowest readable id, which is stable so paging cannot repeat or skip a
    // group between two requests.
    expect(body.items.map((group) => group.partCount)).toEqual([3, 2, 2]);
    expect(body.items[1].sortKey.lowestVisiblePartId).toBe(betaFirst.id);
    expect(body.items[2].sortKey.lowestVisiblePartId).toBe(gammaFirst.id);
  });

  it('carries no blended confidence anywhere on the response', async () => {
    const client = await createAndLogin({ role: Role.ENGINEER });
    await strongAndWeakGroups(client);

    /** Any key name that would read as a single number standing in for the evidence. */
    const forbidden = [
      'confidence',
      'probability',
      'likelihood',
      'composite',
      'weighted',
      'similarity',
      'distance',
      'fuzzy',
      'certainty',
      'totalscore',
    ];
    function offendingKeys(value: unknown, path = '$'): string[] {
      if (Array.isArray(value)) {
        return value.flatMap((entry, index) => offendingKeys(entry, `${path}[${index}]`));
      }
      if (value === null || typeof value !== 'object') return [];
      const found: string[] = [];
      for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
        const lower = key.toLowerCase();
        if (forbidden.some((needle) => lower.includes(needle))) found.push(`${path}.${key}`);
        found.push(...offendingKeys(child, `${path}.${key}`));
      }
      return found;
    }

    const body = await report(client);
    // Every signal is reported separately with its own strength and its own sentence. One
    // number in their place would be unarguable — a reader who disagreed with the ranking
    // would have nothing to disagree with.
    expect(offendingKeys(body)).toEqual([]);
    expect(notesOf(body)).toMatch(/never a sum/i);
    expect(notesOf(body)).toMatch(/two weak signals do not add up to a strong one/i);
  });
});

// ---------------------------------------------------------------------------
// 8. This register proposes and never merges
// ---------------------------------------------------------------------------

describe('this register proposes and never merges', () => {
  it('exposes no endpoint that merges two candidates', async () => {
    // ADMIN, so a refusal can never be mistaken for an access check on the parts.
    const client = await createAndLogin({ role: Role.ADMIN });
    const maker = await createManufacturer();
    const keep = await createPart({ createdById: client.id, name: 'Keeper bracket' });
    const drop = await createPart({ createdById: client.id, name: 'Duplicate bracket' });
    await addAmlRow({ partId: keep.id, manufacturerId: maker.id, mpn: 'MERGE-PROBE-1' });
    await addAmlRow({ partId: drop.id, manufacturerId: maker.id, mpn: 'MERGE-PROBE-1' });
    const assembly = await createPart({ createdById: client.id, name: 'Top assembly' });
    await addBomLine({ parentRevisionId: assembly.revisionId, childPartId: drop.id });

    for (const path of [
      '/api/parts/duplicates',
      '/api/parts/duplicates/merge',
      '/api/parts/merge',
      '/api/duplicates/merge',
      '/api/part-duplicates/merge',
      `/api/parts/${drop.id}/merge`,
      `/api/parts/${drop.id}/merge-into/${keep.id}`,
    ]) {
      const res = await client.post(path, {
        keepId: keep.id,
        dropId: drop.id,
        partIds: [keep.id, drop.id],
      });
      expect(res.status, `POST ${path}`).toBeGreaterThanOrEqual(400);
    }
    expect((await client.put('/api/parts/duplicates')).status).toBeGreaterThanOrEqual(400);

    /*
     * Nothing moved. Both parts are still there and the BOM line still points at the one a
     * merge would have retired — which is the whole reason there is no merge: it would rewrite
     * BOM lines, released structures, as-built genealogy and the change history that says what
     * shipped, and afterwards the old rows would simply not be there to compare against.
     */
    expect(await prisma.part.count({ where: { id: { in: [keep.id, drop.id] } } })).toBe(2);
    expect(await prisma.bomLine.count({ where: { childPartId: drop.id } })).toBe(1);
    const body = await report(client);
    expect(body.total).toBe(1);
    expect(body.items[0].partCount).toBe(2);
  });

  it('says on the response that it proposes, never merges, and what to do instead', async () => {
    const client = await createAndLogin({ role: Role.ENGINEER });

    const notes = notesOf(await report(client));
    // On the wire, not only in the route file's header: a client renders the response, and a
    // client that never read the header is exactly the one that will put a Merge button next
    // to this list.
    expect(notes).toMatch(/it never merges/i);
    expect(notes).toMatch(/no merge action here and there will not be one/i);
    expect(notes).toMatch(/rewrite BOM lines/i);
    expect(notes).toMatch(/released structures/i);
    expect(notes).toMatch(/change history that says what shipped/i);
    // And it names the path that does exist, so the refusal is not a dead end.
    expect(notes).toMatch(/replace it where it is used/i);
    expect(notes).toMatch(/through the change process/i);
    // It also refuses to pick a survivor, which is the judgement a merge button would imply
    // somebody had already made.
    expect(notes).toMatch(/does not say which part in a group is the one to keep/i);
  });

  it('writes nothing: there is no candidate row to find afterwards', async () => {
    const client = await createAndLogin({ role: Role.ENGINEER });
    const maker = await createManufacturer();
    const first = await createPart({ createdById: client.id, name: 'Pin, dowel' });
    const second = await createPart({ createdById: client.id, name: 'Dowel pin spare' });
    await addAmlRow({ partId: first.id, manufacturerId: maker.id, mpn: 'DP-3X10' });
    await addAmlRow({ partId: second.id, manufacturerId: maker.id, mpn: 'DP-3X10' });

    const body = await report(client);
    expect(body.total).toBe(1);
    /*
     * Computed on every request, so there is no number to carry and nothing to go stale. The
     * proof: delete one part's AML row and the next read reports nothing — a stored candidate
     * list would still be holding yesterday's answer, and no job exists in this product to
     * refresh it.
     */
    await prisma.manufacturerPart.deleteMany({ where: { partId: second.id } });
    const after = await report(client);
    expect(after.total).toBe(0);
    expect(after.counts.matchesBySignal).toEqual(NO_SIGNALS);
  });
});

// ---------------------------------------------------------------------------
// 9. The honest limits
// ---------------------------------------------------------------------------

describe('the report states what it cannot see', () => {
  it('never finds two interchangeable parts that share no name, MPN or attribute', async () => {
    const client = await createAndLogin({ role: Role.ENGINEER });
    const makerOne = await createManufacturer();
    const makerTwo = await createManufacturer();
    // The same bolt, bought twice from two catalogues and named by two engineers.
    const boltOne = await createPart({ createdById: client.id, name: 'Hex bolt M3x8 zinc' });
    const boltTwo = await createPart({ createdById: client.id, name: 'Screw, cap head 3 mm' });
    await addAmlRow({ partId: boltOne.id, manufacturerId: makerOne.id, mpn: 'HB-M3X8-ZN' });
    await addAmlRow({ partId: boltTwo.id, manufacturerId: makerTwo.id, mpn: 'SCS-3-8' });
    // And the same gasket, entered twice by people who never saw each other's row: no AML
    // rows at all, no attribute values, and two names nothing else shares.
    await createPart({ createdById: client.id, name: 'Gasket, upper housing' });
    await createPart({ createdById: client.id, name: 'Seal, top cover' });

    const body = await report(client);
    /*
     * Four parts, two genuine duplicates, nothing reported — and that is correct behaviour for
     * this feature rather than a bug. It looks at manufacturer part numbers, names and
     * attribute values, so a duplicate that agrees on none of them is invisible to it.
     *
     * Which is why the empty answer has to say so. A clean screen that does not explain what
     * it looked at reads as "the part master is clean", and that is the one conclusion this
     * endpoint must never support.
     */
    expect(body.total).toBe(0);
    expect(body.counts.groups).toBe(0);
    expect(body.counts.fullyRestrictedGroups).toBe(0);
    const notes = notesOf(body);
    expect(notes).toMatch(/It cannot know that two differently-named parts are interchangeable/i);
    expect(notes).toMatch(/no AML rows and a name nothing else shares will never appear here/i);
    expect(notes).toMatch(/An empty list is not evidence that the part master is clean/i);
    expect(notes).toMatch(
      /manufacturer part numbers, part names and custom attribute values\. Nothing else/i
    );
  });
});

// ---------------------------------------------------------------------------
// 10. The caps are stated, never silent
// ---------------------------------------------------------------------------

describe('a cap that bites is counted and said, never a silent truncation', () => {
  it('excludes a match shared by more than 25 parts and says how many and why', async () => {
    const client = await createAndLogin({ role: Role.ENGINEER });
    for (let i = 0; i < 26; i += 1) {
      await createPart({ createdById: client.id, name: 'Shoulder bolt' });
    }

    const body = await report(client);
    /*
     * Twenty-six parts under one normalised name is a naming convention, not twenty-six copies
     * of one part. The two silent answers are both worse than excluding it: including it chains
     * all 26 into a single group and buries every real candidate inside it, and truncating it
     * to 25 publishes a group that is a lie about what matched.
     */
    expect(body.total).toBe(0);
    expect(body.items).toEqual([]);
    expect(body.counts.overBroadMatches).toBe(1);
    // `matchesBySignal` counts matches within the breadth cap, so the excluded one is not
    // double-counted there — it is reported once, as what it is.
    expect(body.counts.matchesBySignal.SAME_NAME).toBe(0);
    expect(body.counts.matchesWithinCap).toBe(0);
    const notes = notesOf(body);
    expect(notes).toMatch(/1 match is shared by more than 25 parts/i);
    expect(notes).toMatch(/counted here and excluded from the grouping/i);
    expect(notes).toMatch(/bury the real candidates/i);
  });

  it('excludes a chain of more than 40 parts and says the chain is why', async () => {
    const client = await createAndLogin({ role: Role.ENGINEER });
    const named: { id: number }[] = [];
    for (let i = 0; i < 25; i += 1) {
      named.push(await createPart({ createdById: client.id, name: 'Chassis panel' }));
    }
    const maker = await createManufacturer();
    // The last of the 25 also shares one MPN with 16 further parts: two matches, each inside
    // the breadth cap, chained through one part into a group of 41.
    const bridge = named[named.length - 1];
    await addAmlRow({ partId: bridge.id, manufacturerId: maker.id, mpn: 'CHAIN-MPN-1' });
    for (let i = 0; i < 16; i += 1) {
      const part = await createPart({ createdById: client.id });
      await addAmlRow({ partId: part.id, manufacturerId: maker.id, mpn: 'CHAIN-MPN-1' });
    }

    const body = await report(client);
    // Both matches are within the breadth cap — 25 and 17 — so this is the GROUP cap biting,
    // not the match cap. Separating the two counts is the only way a reader can tell whether
    // one over-broad key or a long chain of ordinary ones cost them the group.
    expect(body.counts.overBroadMatches).toBe(0);
    expect(body.counts.matchesBySignal.SAME_NAME).toBe(1);
    expect(body.counts.matchesBySignal.SAME_MPN).toBe(1);
    expect(body.counts.overLargeGroups).toBe(1);
    expect(body.total).toBe(0);
    const notes = notesOf(body);
    expect(notes).toMatch(/1 group was excluded for holding more than 40 parts/i);
    expect(notes).toMatch(/Signals chain/i);
    expect(notes).toMatch(/no longer a claim that these are all the same thing/i);
  });

  it('states the scan cap and keeps the complete count, rather than truncating in silence', async () => {
    const client = await createAndLogin({ role: Role.ENGINEER });
    /*
     * 2001 name matches — one more than the grouping reads.
     *
     * Written in one statement rather than through the factory: four thousand round trips would
     * make this the slowest test in the repo, and nothing here is about how a part is created.
     * `updatedAt` is supplied because Prisma's `@updatedAt` is applied by the client and the
     * column carries no database default — the same reason the factories exist.
     */
    await prisma.$executeRawUnsafe(
      `INSERT INTO "Part" ("partNumber", "name", "category", "uom", "createdById", "updatedAt")
       SELECT 'BULK-' || g, 'bulk pair ' || ((g + 1) / 2), 'MECHANICAL', 'ea', $1, now()
       FROM generate_series(1, 4002) AS g`,
      client.id
    );

    const body = await report(client);
    /*
     * The cap is on matches READ, and the count is taken over every match rather than from the
     * length of that list. That is the whole trade: a capped report still states the size of the
     * problem. Reporting 2000 as the answer would be the silent truncation — a register that
     * says it found everything it found.
     */
    expect(body.counts.matchesWithinCap).toBe(2001);
    expect(body.counts.matchesScanned).toBe(2000);
    expect(body.counts.matchesBySignal.SAME_NAME).toBe(2001);
    expect(body.truncated).toBe(true);
    expect(body.total).toBe(2000);
    const notes = notesOf(body);
    expect(notes).toMatch(/grouping stopped after reading 2000 of 2001 matches/i);
    expect(notes).toMatch(/There may be further groups this report does not show/i);
    // And it says which end was left behind. The scan is ordered by signal strength, so the cap
    // can only ever cost the weakest signals — a same-MPN match is never the one dropped, which
    // is the only thing that makes a stated cap acceptable on a register like this.
    expect(notes).toMatch(/strongest signal first/i);
    expect(notes).toMatch(/what was left behind is the weaker end/i);
    expect(notes).toMatch(/`counts.matchesBySignal` is complete/i);
  });

  it('pages the list and reports the whole total, not the length of the page', async () => {
    const client = await createAndLogin({ role: Role.ENGINEER });
    await strongAndWeakGroups(client);

    const first = await report(client, '?pageSize=1');
    // `total` and `counts.groups` describe the whole list at this filter. A total taken from
    // the page is how "showing 1 of 1" appears on a register holding two candidates.
    expect(first.total).toBe(2);
    expect(first.counts.groups).toBe(2);
    expect(first.items).toHaveLength(1);
    expect(first.page).toBe(1);
    expect(first.pageSize).toBe(1);
    expect(first.items[0].score).toBe(3);

    const second = await report(client, '?page=2&pageSize=1');
    expect(second.total).toBe(2);
    expect(second.items).toHaveLength(1);
    expect(second.items[0].score).toBe(2);

    // The page cap is applied and reported, so a caller asking for 1000 can see what they got.
    const capped = await report(client, '?pageSize=1000');
    expect(capped.pageSize).toBe(100);
    // A page nobody can parse is refused rather than guessed at.
    expect((await client.get('/api/parts/duplicates?page=0')).status).toBe(400);
    expect((await client.get('/api/parts/duplicates?pageSize=abc')).status).toBe(400);
  });
});

// ---------------------------------------------------------------------------
// 11. Access: the answer "there are duplicates" cannot depend on who is asking
// ---------------------------------------------------------------------------

describe('a restricted part is counted and stripped, never dropped', () => {
  /** A same-MPN pair in which only the second part is readable by an outsider. */
  async function pairWithOneRestricted() {
    const owner = await createUser({ role: Role.ENGINEER });
    const outsider = await createAndLogin({ role: Role.ENGINEER });
    const maker = await createManufacturer();
    const secret = await createPart({
      createdById: owner.id,
      partNumber: 'DUP-SECRET-1',
      name: 'Classified bracket',
    });
    const open = await createPart({
      createdById: owner.id,
      partNumber: 'DUP-OPEN-1',
      name: 'Shared bracket',
    });
    await addAmlRow({ partId: secret.id, manufacturerId: maker.id, mpn: 'DUP-MPN-11' });
    await addAmlRow({ partId: open.id, manufacturerId: maker.id, mpn: 'DUP-MPN-11' });
    await restrictPartTo(secret.id, [owner.id], owner.id);
    return { owner, outsider, secret, open };
  }

  it('keeps the restricted part in its place with its identity gone', async () => {
    const { outsider, open } = await pairWithOneRestricted();

    const body = await report(outsider);
    expect(body.total).toBe(1);
    const [group] = body.items;
    // Dropping it would publish a group of one, which is not a duplicate candidate at all —
    // so the group would vanish and the outsider would be told there is nothing to look at.
    expect(group.partCount).toBe(2);
    expect(group.redactedParts).toBe(1);
    expect(group.parts).toHaveLength(2);
    const [stripped, visible] = group.parts;
    expect(stripped).toMatchObject({
      redacted: true,
      id: null,
      partNumber: 'Restricted',
      name: 'Restricted',
    });
    // `id` is null rather than real: a real id beside a 'Restricted' label hands a client
    // everything it needs to render the link anyway.
    expect(stripped.id).toBeNull();
    expect(visible.id).toBe(open.id);
    expect(visible.partNumber).toBe('DUP-OPEN-1');
    const json = JSON.stringify(body);
    expect(json).not.toContain('DUP-SECRET-1');
    expect(json).not.toContain('Classified bracket');
    expect(body.counts.fullyRestrictedGroups).toBe(0);
    expect(notesOf(body)).toMatch(
      /keeps its place in the group and shows as Restricted with no id/i
    );
  });

  it('still names the matched MPN, because the match holds a part this caller can read', async () => {
    const { outsider } = await pairWithOneRestricted();

    const body = await report(outsider);
    const [signal] = body.items[0].signals;
    // The label is already a fact about `DUP-OPEN-1`, which this caller can see: suppressing
    // it would leave them a group they cannot act on with no statement of what joined it.
    expect(signal.signal).toBe('SAME_MPN');
    expect(signal.examples).toEqual(['dup-mpn-11']);
    expect(signal.matches).toBe(1);
    expect(signal.redactedMatches).toBe(0);
  });

  it('never uses a restricted part id as the tie-breaker', async () => {
    const { outsider, secret, open } = await pairWithOneRestricted();

    const body = await report(outsider);
    // The restricted part was created first, so it holds the lowest id in the group. The sort
    // key is the lowest id THIS CALLER MAY READ — a tie-breaker is still an identity, and a
    // payload that carried the hidden one would disclose it in the one field nobody inspects.
    expect(secret.id).toBeLessThan(open.id);
    expect(body.items[0].sortKey.lowestVisiblePartId).toBe(open.id);
    expect(JSON.stringify(body)).not.toContain(`"lowestVisiblePartId":${secret.id}`);
  });

  it('counts a match whose every part is restricted and names it nowhere', async () => {
    const owner = await createUser({ role: Role.ENGINEER });
    const outsider = await createAndLogin({ role: Role.ENGINEER });
    const maker = await createManufacturer();
    const secretA = await createPart({
      createdById: owner.id,
      partNumber: 'DUP-SECRET-A',
      name: 'Hidden one',
    });
    const secretB = await createPart({
      createdById: owner.id,
      partNumber: 'DUP-SECRET-B',
      name: 'Housing, shared',
    });
    const openC = await createPart({
      createdById: owner.id,
      partNumber: 'DUP-OPEN-C',
      name: 'housing  shared',
    });
    // A and B share an MPN; B and C share a normalised name. One chain, three parts, and only
    // C is readable.
    await addAmlRow({ partId: secretA.id, manufacturerId: maker.id, mpn: 'SECRET-MPN-77' });
    await addAmlRow({ partId: secretB.id, manufacturerId: maker.id, mpn: 'SECRET-MPN-77' });
    await restrictPartTo(secretA.id, [owner.id], owner.id);
    await restrictPartTo(secretB.id, [owner.id], owner.id);

    const body = await report(outsider);
    expect(body.total).toBe(1);
    const [group] = body.items;
    expect(group.partCount).toBe(3);
    expect(group.redactedParts).toBe(2);
    expect(group.parts.filter((part) => part.redacted)).toHaveLength(2);
    expect(group.parts.find((part) => part.id === openC.id)).toBeDefined();

    const [strongest, weaker] = group.signals;
    /*
     * The group is scored 4 on a match whose evidence cannot be shown. That is deliberate and
     * it is the asymmetry the rule turns on: the STRENGTH of a signal says only that these
     * parts are probably one part, which the caller can already see from the group. The MPN
     * itself is a fact about two parts they may not know exist, so it is counted in
     * `redactedMatches` and published nowhere.
     */
    expect(group.score).toBe(4);
    expect(strongest.signal).toBe('SAME_MPN');
    expect(strongest.matches).toBe(1);
    expect(strongest.examples).toEqual([]);
    expect(strongest.redactedMatches).toBe(1);
    // The name match does hold a readable part, so it is named normally.
    expect(weaker.signal).toBe('SAME_NAME');
    expect(weaker.examples).toEqual(['housing shared']);
    expect(weaker.redactedMatches).toBe(0);

    const json = JSON.stringify(body);
    expect(json).not.toContain('SECRET-MPN-77');
    expect(json).not.toContain('secret-mpn-77');
    expect(json).not.toContain('DUP-SECRET-A');
    expect(json).not.toContain('DUP-SECRET-B');
    expect(json).not.toContain('Hidden one');
    expect(json).not.toContain('Housing, shared');
  });

  it('counts a group it can show nothing of, so "no duplicates" is never the answer', async () => {
    const owner = await createUser({ role: Role.ENGINEER });
    const ownerClient = await login(owner);
    const outsider = await createAndLogin({ role: Role.ENGINEER });
    const maker = await createManufacturer();
    const first = await createPart({
      createdById: owner.id,
      partNumber: 'DUP-WALLED-1',
      name: 'Walled part one',
    });
    const second = await createPart({
      createdById: owner.id,
      partNumber: 'DUP-WALLED-2',
      name: 'Walled part two',
    });
    await addAmlRow({ partId: first.id, manufacturerId: maker.id, mpn: 'WALLED-MPN-1' });
    await addAmlRow({ partId: second.id, manufacturerId: maker.id, mpn: 'WALLED-MPN-1' });
    await restrictPartTo(first.id, [owner.id], owner.id);
    await restrictPartTo(second.id, [owner.id], owner.id);

    const body = await report(outsider);
    /*
     * Four `Restricted` rows are not an actionable candidate, so the group is not listed. But
     * it is COUNTED, and the note says so — because the alternative is an outsider reading a
     * clean register while a duplicate sits behind a wall, and "are there duplicates?" would
     * then have a different answer depending on who asked.
     */
    expect(body.total).toBe(0);
    expect(body.items).toEqual([]);
    expect(body.counts.fullyRestrictedGroups).toBe(1);
    expect(notesOf(body)).toMatch(
      /1 further group hold[s]? only parts you do not have access to/i
    );
    expect(notesOf(body)).toMatch(/counted rather than listed/i);
    expect(notesOf(body)).toMatch(/would read as complete when it is not/i);
    const json = JSON.stringify(body);
    expect(json).not.toContain('DUP-WALLED-1');
    expect(json).not.toContain('WALLED-MPN-1');
    expect(json).not.toContain('Walled part one');

    // The grant, not the role, is what opens it: the same request from the user who holds it
    // returns the group in full.
    const granted = await report(ownerClient);
    expect(granted.total).toBe(1);
    expect(granted.counts.fullyRestrictedGroups).toBe(0);
    expect(granted.items[0].redactedParts).toBe(0);
    expect(granted.items[0].parts.map((part) => part.id)).toEqual([first.id, second.id]);
  });

  it('counts a weak fully-restricted group against minScore, not against access', async () => {
    const owner = await createUser({ role: Role.ENGINEER });
    const outsider = await createAndLogin({ role: Role.ENGINEER });
    const first = await createPart({ createdById: owner.id, name: 'Twin name plate' });
    const second = await createPart({ createdById: owner.id, name: 'twin-name-plate' });
    await restrictPartTo(first.id, [owner.id], owner.id);
    await restrictPartTo(second.id, [owner.id], owner.id);

    const strict = await report(outsider, '?minScore=3');
    /*
     * The funnel order is part of what these counts mean, and this is the case that shows it:
     * the group scores 2, so `minScore=3` excludes it before access is ever consulted. Counting
     * it as fully restricted instead would tell the caller there is something behind the wall
     * that their own filter would have excluded for everybody — a hint of hidden data where
     * there is none, and two counts that describe the same group.
     */
    expect(strict.counts.belowMinScore).toBe(1);
    expect(strict.counts.fullyRestrictedGroups).toBe(0);
    expect(notesOf(strict)).not.toMatch(/only parts you do not have access to/i);

    const open = await report(outsider, '?minScore=1');
    expect(open.counts.belowMinScore).toBe(0);
    expect(open.counts.fullyRestrictedGroups).toBe(1);
  });

  it('serves a VIEWER the register and refuses them any write on its path', async () => {
    const viewer = await createAndLogin({ role: Role.VIEWER });
    const admin = await createAndLogin({ role: Role.ADMIN });
    const maker = await createManufacturer();
    const first = await createPart({ createdById: viewer.id, name: 'Clip, retaining' });
    const second = await createPart({ createdById: viewer.id, name: 'Retainer clip spare' });
    await addAmlRow({ partId: first.id, manufacturerId: maker.id, mpn: 'RC-7' });
    await addAmlRow({ partId: second.id, manufacturerId: maker.id, mpn: 'RC-7' });

    const body = await report(viewer);
    // Reading the shortlist is reading the part master, which a VIEWER may do — and must, since
    // the people who notice a duplicate are often the ones held at read-only.
    expect(body.total).toBe(1);
    expect(body.items[0].partCount).toBe(2);
    /*
     * A VIEWER's write is refused with 403 by the app-wide guard in middleware/rbac.ts, which
     * runs before routing — so the refusal does not depend on this router having been written
     * carefully, and it is 403 rather than 404 because a read-only role already knows the path
     * exists: they may read it.
     */
    for (const res of [
      await viewer.post('/api/parts/duplicates'),
      await viewer.put('/api/parts/duplicates'),
      await viewer.patch('/api/parts/duplicates'),
    ]) {
      expect(res.status).toBe(403);
      expect(res.body.error).toMatch(/read-only/i);
    }
    /*
     * And for a caller the guard lets through, the same writes are 404: the router mounts one
     * GET and nothing else, so there is no write on the register at all. Both halves are
     * needed — a 403 alone would be consistent with a write endpoint that exists.
     */
    expect((await admin.post('/api/parts/duplicates')).status).toBe(404);
    expect((await admin.put('/api/parts/duplicates')).status).toBe(404);
  });
});
