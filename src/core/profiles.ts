/**
 * Metric library and funder profiles (evidence maps).
 *
 * Pure data + two tiny helpers. No Forge imports, no clock (time is passed in).
 *
 * Conventions the library relies on (all plain Jira labels on direct children of the epic):
 *   session, enrolment, assessment + improved, book-drop, workshop, partner-school,
 *   volunteer-onboarding. Plus ONE optional numeric custom field, "Participants".
 * The universal metrics (work_*, contributors) need no conventions at all.
 */
import type {
  FunderProfile,
  GrantConfig,
  IsoDateTime,
  MetricDef,
  PeriodSpec,
  ProfileMetricItem,
  ProfileNarrativeItem,
} from './contracts';

/** Name of the single numeric custom field Cairn can use. */
export const PARTICIPANTS_FIELD = 'Participants';

// ---------------------------------------------------------------------------
// Metric library
// ---------------------------------------------------------------------------

const defs: MetricDef[] = [
  // ---- Program metrics (label conventions) ----
  {
    id: 'sessions_delivered',
    label: 'Sessions delivered',
    unit: 'sessions',
    description: 'Reading sessions completed in the period: done items labeled "session", by date resolved.',
    source: { kind: 'count', filter: { labelsAny: ['session'], statusCategories: ['done'] }, windowOn: 'resolved' },
  },
  {
    id: 'children_enrolled',
    label: 'Children enrolled',
    unit: 'children',
    description: 'Sum of the Participants field on items labeled "enrolment", by date created.',
    source: { kind: 'field', field: PARTICIPANTS_FIELD, agg: 'sum', filter: { labelsAny: ['enrolment'] }, windowOn: 'created' },
  },
  {
    id: 'volunteer_tutors',
    label: 'Volunteer tutors',
    unit: 'volunteers',
    description: 'Different people who delivered at least one session in the period (distinct assignees of done "session" items).',
    source: { kind: 'distinctAssignees', filter: { labelsAny: ['session'], statusCategories: ['done'] }, windowOn: 'resolved' },
  },
  {
    id: 'volunteers_onboarded',
    label: 'Volunteers onboarded',
    unit: 'volunteers',
    description: 'Volunteer onboarding items completed in the period: done items labeled "volunteer-onboarding".',
    source: { kind: 'count', filter: { labelsAny: ['volunteer-onboarding'], statusCategories: ['done'] }, windowOn: 'resolved' },
  },
  {
    id: 'books_distributed',
    label: 'Book drops completed',
    unit: 'book drops',
    description: 'Book drops completed in the period: done items labeled "book-drop", by date resolved.',
    source: { kind: 'count', filter: { labelsAny: ['book-drop'], statusCategories: ['done'] }, windowOn: 'resolved' },
  },
  {
    id: 'family_workshops',
    label: 'Family workshops held',
    unit: 'workshops',
    description: 'Family workshops held in the period: done items labeled "workshop", by date resolved.',
    source: { kind: 'count', filter: { labelsAny: ['workshop'], statusCategories: ['done'] }, windowOn: 'resolved' },
  },
  {
    id: 'reading_level_gains',
    label: 'Reading-level gains',
    unit: 'children',
    description:
      'Children whose reading level went up at re-assessment: done items labeled both "assessment" and "improved", by date resolved.',
    source: {
      kind: 'count',
      filter: { labelsAll: ['assessment', 'improved'], statusCategories: ['done'] },
      windowOn: 'resolved',
    },
  },
  {
    id: 'schools_partnered',
    label: 'Partner schools',
    unit: 'schools',
    description: 'Partner schools signed up in the period: done items labeled "partner-school", by date resolved.',
    source: { kind: 'count', filter: { labelsAny: ['partner-school'], statusCategories: ['done'] }, windowOn: 'resolved' },
  },

  // ---- Universal metrics: work on any epic with zero conventions ----
  {
    id: 'work_completed',
    label: 'Work items completed',
    unit: 'items',
    description: 'Items in this epic that were finished during the period (status category Done, by date resolved).',
    source: { kind: 'count', filter: { statusCategories: ['done'] }, windowOn: 'resolved' },
  },
  {
    id: 'work_open',
    label: 'Work items still open',
    unit: 'items',
    description: 'Items in this epic not yet done, as of today (To Do and In Progress).',
    source: { kind: 'count', filter: { statusCategories: ['new', 'indeterminate'] }, windowOn: 'none' },
  },
  {
    id: 'work_added',
    label: 'Work items added',
    unit: 'items',
    description: 'New items added to this epic during the period (by date created).',
    source: { kind: 'count', filter: {}, windowOn: 'created' },
  },
  {
    id: 'contributors',
    label: 'People involved',
    unit: 'people',
    description: 'Different people assigned to work in this epic.',
    source: { kind: 'distinctAssignees', filter: {}, windowOn: 'none' },
  },
];

export const METRIC_LIBRARY: Record<string, MetricDef> = Object.fromEntries(defs.map((d) => [d.id, d]));

/** Metric ids that need no label or field conventions. */
export const UNIVERSAL_METRIC_IDS: readonly string[] = ['work_completed', 'work_open', 'work_added', 'contributors'];

// ---------------------------------------------------------------------------
// Funder profiles
// ---------------------------------------------------------------------------

const m = (metricId: string, required: boolean, label?: string): ProfileMetricItem =>
  label === undefined ? { kind: 'metric', metricId, required } : { kind: 'metric', metricId, required, label };

const n = (id: string, heading: string, prompt: string, required: boolean): ProfileNarrativeItem => ({
  kind: 'narrative',
  id,
  heading,
  prompt,
  required,
});

export const PROFILES: FunderProfile[] = [
  {
    id: 'generic',
    name: 'Progress summary',
    shortName: 'Progress summary',
    cadence: 'quarterly',
    sections: [
      {
        title: 'Progress at a glance',
        items: [
          m('work_completed', true),
          m('work_added', true),
          m('work_open', true),
          m('contributors', true),
        ],
      },
      {
        title: 'Narrative',
        items: [
          n('what_we_did', 'What we did', 'Summarise the main work completed during this period.', false),
          n('whats_next', "What's next", 'Describe the priorities for the coming period.', false),
        ],
      },
    ],
  },
  {
    id: 'community_foundation',
    name: 'Community Foundation: quarterly progress',
    shortName: 'Community Foundation',
    cadence: 'quarterly',
    sections: [
      {
        title: 'Reach',
        items: [
          m('children_enrolled', true, 'Children enrolled this quarter'),
          m('schools_partnered', false, 'Partner schools'),
          m('family_workshops', false, 'Family workshops held'),
        ],
      },
      {
        title: 'Delivery',
        items: [
          m('sessions_delivered', true, 'Reading sessions delivered'),
          m('volunteer_tutors', true, 'Active volunteer tutors'),
          m('volunteers_onboarded', false, 'New volunteers trained'),
          m('books_distributed', false, 'Book drops completed'),
        ],
      },
      {
        title: 'Outcomes',
        items: [
          m('reading_level_gains', true, 'Children who improved their reading level'),
          n(
            'story_of_change',
            'Story of change',
            'Share one example that shows the difference the program made this quarter. Please do not include identifying details.',
            true,
          ),
        ],
      },
      {
        title: 'Learning',
        items: [
          n(
            'challenges',
            'Challenges',
            'What did not go as planned this quarter, and what did you do about it?',
            false,
          ),
        ],
      },
    ],
  },
  {
    id: 'city_council',
    name: 'City Council: annual outcomes return',
    shortName: 'City Council',
    cadence: 'annual',
    sections: [
      {
        title: 'Partnership and capacity',
        items: [
          m('schools_partnered', true, 'Schools and settings in partnership'),
          m('volunteer_tutors', true, 'Volunteers mobilised'),
          m('volunteers_onboarded', false, 'Volunteers recruited and trained'),
        ],
      },
      {
        title: 'Residents supported',
        items: [
          m('children_enrolled', false, 'Children and young people supported'),
          m('sessions_delivered', false, 'Support sessions provided'),
          m('family_workshops', false, 'Parent and carer workshops'),
          m('books_distributed', false, 'Book drops to households'),
        ],
      },
      {
        title: 'Outcomes achieved',
        items: [
          m('reading_level_gains', false, 'Children with measured improvement in reading'),
          n(
            'value_for_money',
            'Value for money',
            'Explain how the grant was used efficiently and what additional resources (volunteer time, donations in kind) it helped to attract.',
            true,
          ),
        ],
      },
    ],
  },
];

export function getProfile(id: string): FunderProfile | undefined {
  return PROFILES.find((p) => p.id === id);
}

/** Metric ids a profile uses, in profile order. */
export function profileMetricIds(profile: FunderProfile): string[] {
  const out: string[] = [];
  for (const s of profile.sections) {
    for (const item of s.items) {
      if (item.kind === 'metric' && !out.includes(item.metricId)) out.push(item.metricId);
    }
  }
  return out;
}

/**
 * Starting GrantConfig for an epic: every library metric the chosen profiles need is mapped.
 * Unknown funder ids throw (a typo should be loud, not a silently empty report).
 */
export function defaultGrantConfig(input: {
  epicKey: string;
  programmeName: string;
  funderIds: string[];
  period: PeriodSpec;
  nowIso: IsoDateTime;
  /** Funders the user added themselves (see customFunders.ts); looked up after the built-in ones. */
  extraProfiles?: readonly FunderProfile[];
}): GrantConfig {
  const metrics: Record<string, MetricDef> = {};
  for (const fid of input.funderIds) {
    const profile = getProfile(fid) ?? input.extraProfiles?.find((p) => p.id === fid);
    if (!profile) throw new Error(`Unknown funder profile: ${fid}`);
    for (const mid of profileMetricIds(profile)) {
      const def = METRIC_LIBRARY[mid];
      if (def && !metrics[mid]) metrics[mid] = structuredClone(def);
    }
  }
  return {
    epicKey: input.epicKey,
    programmeName: input.programmeName,
    funderIds: [...input.funderIds],
    period: input.period,
    metrics,
    manual: {},
    owners: {},
    gapTasks: {},
    updatedAt: input.nowIso,
  };
}
