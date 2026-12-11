/**
 * Sample program: a fictional literacy charity's autumn term, as a declarative spec.
 * The loader (src/service.ts) creates the epic and the child Tasks from this; nothing here
 * touches Jira. Everything is labeled as sample data and every name is made up.
 *
 * Constraints this respects so it works on ANY Jira Cloud site:
 *   - default issue types only (one Epic, children are Tasks), labels for conventions;
 *   - at most one numeric custom field ("Participants"); `participants` is ignored if the
 *     loader could not create it (field metrics then fall back);
 *   - Jira cannot backdate, so created/resolved will be "now": use `samplePeriod(today)`.
 *
 * Deliberately messy items (see MESSY_LABELS / `messy`) exist so the "Work not counted"
 * list has something real to show. Reading-level gains are deliberately ABSENT at load
 * time (no done "assessment"+"improved" task); SAMPLE_GAP_FILL is what the demo adds later
 * so the red "Missing: reading-level gains" line turns green.
 */
import type { MetricDef, PeriodSpec, StatusCategory } from './contracts';

export const SAMPLE_PROGRAMME_NAME = 'Reading Buddies';
/** Label the loader puts on the epic so sample data is always recognisable (and removable). */
export const SAMPLE_EPIC_LABEL = 'cairn-sample';

// ---------------------------------------------------------------------------
// People. We cannot create Atlassian accounts, so every role maps to the INSTALLING USER
// when the sample is loaded. Display names are only used in descriptions/comments.
// Consequence: a distinct-assignee count would read 1 on a loaded site, so the sample does not use one for its volunteer
// figure. Each volunteer has a roster item instead (see SAMPLE_VOLUNTEER_TUTORS below).
// ---------------------------------------------------------------------------

export type AssigneeRole = 'tendai' | 'amara' | 'volunteer';

export const SAMPLE_PEOPLE = {
  tendai: { displayName: 'Tendai', title: 'Program manager and grant writer' },
  amara: { displayName: 'Amara', title: 'Field coordinator' },
  volunteers: [
    { displayName: 'Priya' },
    { displayName: 'Daniel' },
    { displayName: 'Marguerite' },
    { displayName: 'Kofi' },
    { displayName: 'Sam' },
  ],
} as const;

/** Label on the sample's volunteer roster items. Only the sample uses it; it is not part of the label conventions. */
export const SAMPLE_VOLUNTEER_LABEL = 'volunteer-active';

export interface SampleTask {
  summary: string;
  description: string;
  labels: string[];
  statusCategory: StatusCategory;
  /** Value for the "Participants" field; null = leave empty. */
  participants: number | null;
  assigneeRole: AssigneeRole | null;
  /** Present only on deliberately messy items (why it exists). */
  messy?: 'noLabels' | 'typoLabel' | 'unassigned' | 'spellingVariant' | 'unconventionalLabel';
}

export interface SampleProgramme {
  epic: { summary: string; description: string; labels: string[] };
  /** Name of the numeric custom field the loader will try to create. */
  participantsFieldName: string;
  tasks: SampleTask[];
}

/** Labels that are intentionally NOT in the metric library (typos and strays). */
export const MESSY_LABELS: readonly string[] = ['sesion', 'enrollment', 'misc'];

type Role = AssigneeRole | null;

const T = (
  summary: string,
  description: string,
  labels: string[],
  statusCategory: StatusCategory,
  assigneeRole: Role,
  participants: number | null = null,
  messy?: SampleTask['messy'],
): SampleTask => ({
  summary,
  description,
  labels,
  statusCategory,
  participants,
  assigneeRole,
  ...(messy ? { messy } : {}),
});

const session = (school: string, group: string, when: string, status: StatusCategory, vol: string): SampleTask =>
  T(
    `Reading Buddies session: ${school}, ${group} (${when})`,
    `One-to-one reading session at ${school} with ${group}. Volunteer tutor: ${vol}.`,
    ['session'],
    status,
    'volunteer',
  );

const enrol = (school: string, group: string, n: number | null): SampleTask =>
  T(
    n === null ? `Enrolment: ${school}, ${group} (numbers to confirm)` : `Enrolment: ${school}, ${group}`,
    n === null
      ? `Enrolment batch for ${group} at ${school}. Waiting on the school office for the final list.`
      : `Enrolment batch for ${group} at ${school}: ${n} children signed up with parental consent.`,
    ['enrolment'],
    'done',
    'amara',
    n,
  );

const baseline = (child: string, school: string, status: StatusCategory): SampleTask =>
  T(
    `Baseline reading assessment: ${child} (${school})`,
    `Reading level assessed at the start of term for ${child}.`,
    ['assessment'],
    status,
    'amara',
  );

export const SAMPLE_PROGRAMME: SampleProgramme = {
  epic: {
    summary: 'Reading Buddies: Autumn term',
    description:
      'SAMPLE DATA created by Cairn so you can try it without touching your own projects. ' +
      'Reading Buddies is a made-up volunteer reading program for primary-school children. ' +
      'Delete this epic whenever you like; nothing else depends on it.',
    labels: [SAMPLE_EPIC_LABEL],
  },
  participantsFieldName: 'Participants',
  tasks: [
    // ---- Partner schools ----
    T('Partner school agreement: Greenfield Junior School', 'Signed data-sharing and safeguarding agreement.', ['partner-school'], 'done', 'tendai'),
    T("Partner school agreement: St Anne's Primary", 'Signed data-sharing and safeguarding agreement.', ['partner-school'], 'done', 'tendai'),
    T('Partner school agreement: Riverside Primary', 'Signed data-sharing and safeguarding agreement.', ['partner-school'], 'done', 'tendai'),
    T('Partner school agreement: Oakhill Academy', 'Signed data-sharing and safeguarding agreement.', ['partner-school'], 'done', 'tendai'),
    T('Partner school agreement: Millbrook Community School', 'Agreement drafted; waiting for the head teacher to sign.', ['partner-school'], 'indeterminate', 'tendai'),

    // ---- Enrolment batches (Participants sums to 214 across labeled "enrolment") ----
    enrol('Greenfield Junior School', 'Year 3', 24),
    enrol('Greenfield Junior School', 'Year 4', 18),
    enrol("St Anne's Primary", 'Year 2', 22),
    enrol("St Anne's Primary", 'Year 3', 16),
    enrol('Riverside Primary', 'Year 3', 28),
    enrol('Riverside Primary', 'Year 4', 20),
    enrol('Oakhill Academy', 'Year 7 catch-up', 15),
    enrol('Hartley Road Primary', 'Year 2', 26),
    enrol('Hartley Road Primary', 'Year 3', 19),
    enrol('Millbrook Community School', 'Year 3', 26),
    enrol('Oakhill Academy', 'Year 8 catch-up', null),

    // ---- Sessions: done ----
    session('Greenfield Junior School', 'Year 3', 'Tue wk 1', 'done', 'Priya'),
    session('Greenfield Junior School', 'Year 3', 'Tue wk 2', 'done', 'Priya'),
    session('Greenfield Junior School', 'Year 4', 'Wed wk 2', 'done', 'Daniel'),
    session('Greenfield Junior School', 'Year 4', 'Wed wk 3', 'done', 'Daniel'),
    session("St Anne's Primary", 'Year 2', 'Thu wk 1', 'done', 'Marguerite'),
    session("St Anne's Primary", 'Year 2', 'Thu wk 2', 'done', 'Marguerite'),
    session("St Anne's Primary", 'Year 3', 'Thu wk 3', 'done', 'Kofi'),
    session('Riverside Primary', 'Year 3', 'Mon wk 2', 'done', 'Sam'),
    session('Riverside Primary', 'Year 3', 'Mon wk 3', 'done', 'Sam'),
    session('Riverside Primary', 'Year 4', 'Tue wk 3', 'done', 'Priya'),
    session('Oakhill Academy', 'Year 7 catch-up', 'Fri wk 2', 'done', 'Kofi'),
    session('Oakhill Academy', 'Year 7 catch-up', 'Fri wk 3', 'done', 'Kofi'),
    session('Hartley Road Primary', 'Year 2', 'Wed wk 3', 'done', 'Daniel'),
    session('Hartley Road Primary', 'Year 3', 'Wed wk 4', 'done', 'Marguerite'),
    // ---- Sessions: in progress / upcoming ----
    session('Hartley Road Primary', 'Year 3', 'Wed wk 5', 'indeterminate', 'Marguerite'),
    session('Millbrook Community School', 'Year 3', 'Thu wk 5', 'indeterminate', 'Sam'),
    session('Riverside Primary', 'Year 4', 'Tue wk 5', 'indeterminate', 'Priya'),
    session("St Anne's Primary", 'Year 3', 'Thu wk 6', 'new', 'Kofi'),
    session('Greenfield Junior School', 'Year 3', 'Tue wk 6', 'new', 'Priya'),

    // ---- Baseline assessments (done) and end-of-term re-assessments (still to do). ----
    // Nothing here is labeled "improved": reading-level gains start out missing on purpose.
    baseline('Amir K.', 'Greenfield Junior School', 'done'),
    baseline('Zainab M.', 'Greenfield Junior School', 'done'),
    baseline('Lucy T.', "St Anne's Primary", 'done'),
    baseline('Tomasz W.', 'Riverside Primary', 'done'),
    T('End-of-term re-assessment: Amir K. (Greenfield Junior School)', 'Re-assess reading level in the last week of term.', ['assessment'], 'new', 'amara'),
    T('End-of-term re-assessment: Lucy T. (St Anne\'s Primary)', 'Re-assess reading level in the last week of term.', ['assessment'], 'new', 'amara'),

    // ---- Book drops ----
    T('Book drop: 40 take-home readers to Greenfield Junior School', 'Donated early readers sorted by level and delivered.', ['book-drop'], 'done', 'amara'),
    T("Book drop: 35 take-home readers to St Anne's Primary", 'Donated early readers sorted by level and delivered.', ['book-drop'], 'done', 'amara'),
    T('Book drop: 30 chapter books to Oakhill Academy', 'Chapter books chosen with the school librarian.', ['book-drop'], 'indeterminate', 'amara'),

    // ---- Family workshops ----
    T('Family workshop: reading together at home (Greenfield Junior School)', 'Evening workshop for parents and carers, 14 families attended.', ['workshop'], 'done', 'tendai', 14),
    T("Family workshop: reading together at home (St Anne's Primary)", 'After-school workshop for parents and carers, 11 families attended.', ['workshop'], 'done', 'amara', 11),
    T('Family workshop: half-term story morning (Riverside Primary)', 'Planned for half term; venue booked, flyers to print.', ['workshop'], 'new', 'amara'),

    // ---- Volunteer onboarding ----
    T('Volunteer onboarding: safeguarding briefing (Priya, Daniel)', 'Two-hour briefing and DBS check confirmation.', ['volunteer-onboarding'], 'done', 'amara'),
    T('Volunteer onboarding: safeguarding briefing (Marguerite, Kofi)', 'Two-hour briefing and DBS check confirmation.', ['volunteer-onboarding'], 'done', 'amara'),
    T('Volunteer onboarding: shadow session and buddy pairing (Sam)', 'Shadowed two sessions, paired with an experienced buddy.', ['volunteer-onboarding'], 'done', 'amara'),
    T('Volunteer onboarding: recruit and brief the next cohort', 'Draft the recruitment post and book the briefing room.', ['volunteer-onboarding'], 'indeterminate', 'tendai'),

    // ---- Deliberately messy items ("Work not counted" has something real to show) ----
    T('Follow up with Mrs Okafor about the library room booking', 'Mentioned in the corridor, never ticketed properly. No labels.', [], 'indeterminate', 'amara', null, 'noLabels'),
    T('Reading Buddies session: Riverside Primary, Year 4 (Mon wk 4)', 'Session was delivered but the label was mistyped.', ['sesion'], 'done', 'volunteer', null, 'typoLabel'),
    T('Reading Buddies session: Oakhill Academy, Year 7 catch-up (Fri wk 4)', 'Delivered by a drop-in volunteer; nobody was assigned in Jira.', ['session'], 'done', null, null, 'unassigned'),
    T('Enrolment: Hartley Road Primary, Year 4 late joiners', 'US spelling on the label, so the enrolment convention misses it. 12 children.', ['enrollment'], 'done', 'amara', 12, 'spellingVariant'),
    T('Order lanyards and name badges for volunteers', 'Admin task with a stray label.', ['misc'], 'done', 'tendai', null, 'unconventionalLabel'),

    // ---- Volunteer roster: one item per tutor. Appended last so the position of every item above never moves. ----
    ...SAMPLE_PEOPLE.volunteers.map((v) =>
      T(
        `Volunteer tutor active this term: ${v.displayName}`,
        `Roster entry: ${v.displayName} is an active Reading Buddies volunteer tutor this term. One item per tutor, so the sample can show a believable tutor count even though every item is assigned to the one real user.`,
        [SAMPLE_VOLUNTEER_LABEL],
        'done',
        'amara',
      ),
    ),
  ],
};

/**
 * The sample's own definition of "Volunteer tutors": it counts the roster items above. Cairn applies it only when it
 * sets up a sample epic (see setupSampleGrant); the built-in measure, which counts different people assigned to done
 * sessions, is untouched and still what every real epic uses.
 */
export const SAMPLE_VOLUNTEER_TUTORS: MetricDef = {
  id: 'volunteer_tutors',
  label: 'Volunteer tutors',
  unit: 'volunteers',
  description:
    'Sample program only: counts the roster items labeled "volunteer-active", one per tutor. (On a real epic this measure counts different people assigned to done sessions.)',
  source: { kind: 'count', filter: { labelsAny: [SAMPLE_VOLUNTEER_LABEL], statusCategories: ['done'] }, windowOn: 'resolved' },
};

/**
 * Added later by the demo ("Amara logs the assessment results"): four done re-assessment
 * tasks labeled assessment + improved. Loading these turns reading_level_gains from
 * missing (red) to 4 (green).
 */
export const SAMPLE_GAP_FILL: SampleTask[] = [
  T('Re-assessment: Zainab M. (Greenfield Junior School), improved', 'Moved up from level 2 to level 4 over the term.', ['assessment', 'improved'], 'done', 'amara'),
  T('Re-assessment: Tomasz W. (Riverside Primary), improved', 'Moved up from level 3 to level 5 over the term.', ['assessment', 'improved'], 'done', 'amara'),
  T('Re-assessment: Hannah B. (St Anne\'s Primary), improved', 'Moved up from level 1 to level 3 over the term.', ['assessment', 'improved'], 'done', 'amara'),
  T('Re-assessment: Joel P. (Hartley Road Primary), improved', 'Moved up from level 4 to level 5 over the term.', ['assessment', 'improved'], 'done', 'amara'),
];

/**
 * The sample grant period. Jira cannot backdate created/resolved, so everything loaded is
 * dated "now": the grant starts the day before `todayIso` (site-local "YYYY-MM-DD") to be
 * safe across timezone boundaries.
 */
export function samplePeriod(todayIso: string): PeriodSpec {
  const [y, mo] = todayIso.split('-').map(Number) as [number, number, number];
  // Jira can't backdate, so every sample item is dated "now". The first day of the current calendar quarter
  // always contains it, however the site's clock and timezone fall, and reads like a real reporting period.
  const qStartMonth = Math.floor((mo - 1) / 3) * 3;
  const start = new Date(Date.UTC(y, qStartMonth, 1)).toISOString().slice(0, 10);
  return { kind: 'grantToDate', start };
}
