/**
 * Measures section of the Grant card: see how each funder number is counted and point it at your own
 * labels, issue types, statuses or number field. UI Kit only. Rendered by panel.tsx; it does not render
 * itself.
 *
 * States: not loaded (collapsed), loading, error, empty, list, modal (editing, previewing, saving, error),
 * and a saved notice.
 */
import React, { useCallback, useEffect, useState } from 'react';
import {
  Badge,
  Box,
  Button,
  Heading,
  Inline,
  Label,
  Link,
  Lozenge,
  Modal,
  ModalBody,
  ModalFooter,
  ModalHeader,
  ModalTitle,
  ModalTransition,
  RadioGroup,
  SectionMessage,
  Select,
  Textfield,
  Spinner,
  Stack,
  Text,
} from '@forge/react';
import type { MetricSource } from '../core/contracts';
import { evidenceLink } from '../core/jiraLink';
import { formToSource, sourceToForm, type MeasureForm } from '../core/measures';
import { errorHint } from './copy';
import type { ApiError, ApiResult } from './copy';
import {
  AGG_OPTIONS,
  HOW_OPTIONS,
  LABEL_MODE_OPTIONS,
  MANUAL_NOTE,
  NO_NUMBER_FIELDS_NOTE,
  NUDGE_TEXT,
  WINDOW_OPTIONS,
  customCount,
  fieldChoices,
  labelChoices,
  measureValueText,
  needsMeasureNudge,
  nudgeChips,
  previewLine,
  savedText,
  statusOptions,
  suggestionText,
  typeChoices,
} from './measures-copy';
import type { MeasureRowView, MeasuresView, PreviewView, SavedView } from './measures-copy';
import { softCard } from './styles';

/** "Open in Jira" for the exact search a figure was counted with; "Open the source" for a hand-entered one; nothing otherwise. */
function SearchLink({ evidence }: { evidence: { jql: string | null; url: string | null } }) {
  const link = evidenceLink(evidence);
  return link ? (
    <Link href={link.href} openNewTab>
      {link.label}
    </Link>
  ) : null;
}

export type CallFn = <T = Record<string, never>>(fn: string, payload: Record<string, unknown>) => Promise<ApiResult<T>>;

type Opt<V = string> = { label: string; value: V };

function InlineError({ error }: { error: ApiError }) {
  return (
    <SectionMessage appearance="error" title={error.message}>
      <Text>{errorHint(error)}</Text>
    </SectionMessage>
  );
}

// ---------------------------------------------------------------------------
// Change dialog
// ---------------------------------------------------------------------------

function ChangeMeasure(props: {
  epicKey: string;
  row: MeasureRowView;
  scan: MeasuresView['scan'];
  initial: MetricSource;
  call: CallFn;
  onClose: () => void;
  onSaved: (row: MeasureRowView, saved: SavedView, wasReset?: boolean) => void;
}) {
  const { row, scan, call } = props;
  const [form, setForm] = useState<MeasureForm>(() => sourceToForm(props.initial));
  const [preview, setPreview] = useState<PreviewView | null>(null);
  const [previewing, setPreviewing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  const wasManual = props.initial.kind === 'manual';
  const [typedValue, setTypedValue] = useState<string>(wasManual && row.value !== null ? String(row.value) : '');
  const [typedNote, setTypedNote] = useState('');
  const [typedLink, setTypedLink] = useState('');

  // Any edit makes the last preview stale, so clear it. (No timers: the person presses Preview.)
  const update = (patch: Partial<MeasureForm>) => {
    setForm((f) => ({ ...f, ...patch }));
    setPreview(null);
    setError(null);
  };

  const runPreview = async () => {
    setPreviewing(true);
    setError(null);
    const res = await call<PreviewView>('previewMeasure', { epicKey: props.epicKey, metricId: row.id, source: formToSource(form) });
    setPreviewing(false);
    if (!res.ok) return setError(res.error);
    const { ok: _ok, ...rest } = res;
    setPreview(rest as PreviewView);
  };

  const save = async () => {
    setSaving(true);
    setError(null);
    const manualInput = form.how === 'manual' && typedValue.trim() ? { value: typedValue, note: typedNote, evidenceUrl: typedLink } : undefined;
    const res = await call<SavedView>('setMeasure', { epicKey: props.epicKey, metricId: row.id, source: formToSource(form), manual: manualInput });
    setSaving(false);
    if (!res.ok) return setError(res.error);
    const { ok: _ok, ...rest } = res;
    props.onSaved(row, rest as SavedView);
  };

  const reset = async () => {
    setSaving(true);
    setError(null);
    const res = await call<SavedView>('resetMeasure', { epicKey: props.epicKey, metricId: row.id });
    setSaving(false);
    if (!res.ok) return setError(res.error);
    const { ok: _ok, ...rest } = res;
    props.onSaved(row, rest as SavedView, true);
  };

  const typeOpts = typeChoices(scan, form.types);
  const labelOpts = labelChoices(scan, form.labels);
  const fieldOpts = fieldChoices(scan, form.field);
  const asOpts = (values: string[], opts: Opt[]): Opt[] => values.map((v) => opts.find((o) => o.value === v) ?? { label: v, value: v });
  const manual = form.how === 'manual';
  const busy = saving || previewing;

  return (
    <ModalTransition>
      <Modal onClose={props.onClose} width="medium">
        <ModalHeader>
          <ModalTitle>Change how Cairn counts "{row.label}"</ModalTitle>
        </ModalHeader>
        <ModalBody>
          <Stack space="space.200">
            {row.suggestions.length > 0 ? (
              <Stack space="space.100">
                <Text weight="bold">Suggestions from your board</Text>
                <Inline space="space.100" shouldWrap>
                  {row.suggestions.map((s) => (
                    <Button
                      key={JSON.stringify(s.source)}
                      appearance="subtle"
                      onClick={() => {
                        setForm(sourceToForm(s.source));
                        setPreview(null);
                        setError(null);
                      }}
                    >
                      {suggestionText(s)}
                    </Button>
                  ))}
                </Inline>
                <Text size="small" color="color.text.subtlest">
                  Pick one to fill in the form, then check it with Preview.
                </Text>
              </Stack>
            ) : null}

            <Stack space="space.050">
              <Label labelFor="cairn-how">What should Cairn do?</Label>
              <RadioGroup
                name="cairn-how"
                options={HOW_OPTIONS}
                value={form.how}
                onChange={(e) => update({ how: e.target.value as MeasureForm['how'] })}
              />
            </Stack>

            {manual ? (
              <Stack space="space.100">
                <Text color="color.text.subtle">{MANUAL_NOTE}</Text>
                <Stack space="space.050">
                  <Label labelFor="cairn-manual-value">Value</Label>
                  <Textfield id="cairn-manual-value" value={typedValue} placeholder="For example 120" onChange={(e) => setTypedValue(e.target.value)} />
                </Stack>
                <Stack space="space.050">
                  <Label labelFor="cairn-manual-note">Where it comes from (optional)</Label>
                  <Textfield id="cairn-manual-note" value={typedNote} placeholder="For example, the school sign-in sheets" onChange={(e) => setTypedNote(e.target.value)} />
                </Stack>
                <Stack space="space.050">
                  <Label labelFor="cairn-manual-link">Link to the source (optional)</Label>
                  <Textfield id="cairn-manual-link" value={typedLink} placeholder="https://" onChange={(e) => setTypedLink(e.target.value)} />
                </Stack>
              </Stack>
            ) : (
              <>
                {form.how === 'field' ? (
                  <Stack space="space.100">
                    <Stack space="space.050">
                      <Label labelFor="cairn-field">Number field</Label>
                      <Select
                        inputId="cairn-field"
                        options={fieldOpts}
                        value={fieldOpts.find((o) => o.value === form.field) ?? null}
                        placeholder="Choose a number field"
                        onChange={(o: Opt | null) => update({ field: o?.value ?? '' })}
                      />
                      {fieldOpts.length === 0 ? (
                        <Text size="small" color="color.text.subtlest">
                          {NO_NUMBER_FIELDS_NOTE}
                        </Text>
                      ) : null}
                    </Stack>
                    <Stack space="space.050">
                      <Label labelFor="cairn-agg">Combine the numbers as</Label>
                      <Select
                        inputId="cairn-agg"
                        options={AGG_OPTIONS}
                        value={AGG_OPTIONS.find((o) => o.value === form.agg)}
                        onChange={(o: Opt<MeasureForm['agg']> | null) => o && update({ agg: o.value })}
                      />
                    </Stack>
                  </Stack>
                ) : null}

                <Stack space="space.050">
                  <Label labelFor="cairn-types">Issue types</Label>
                  <Select
                    inputId="cairn-types"
                    isMulti
                    options={typeOpts}
                    value={asOpts(form.types, typeOpts)}
                    placeholder="Any type"
                    onChange={(v: Opt[] | null) => update({ types: (v ?? []).map((o) => o.value) })}
                  />
                </Stack>

                <Stack space="space.050">
                  <Label labelFor="cairn-status">Status</Label>
                  <RadioGroup
                    name="cairn-status"
                    options={statusOptions(form.status)}
                    value={form.status}
                    onChange={(e) => update({ status: e.target.value as MeasureForm['status'] })}
                  />
                </Stack>

                <Stack space="space.050">
                  <Label labelFor="cairn-labels">Labels</Label>
                  <Select
                    inputId="cairn-labels"
                    isMulti
                    options={labelOpts}
                    value={asOpts(form.labels, labelOpts)}
                    placeholder="Any label"
                    onChange={(v: Opt[] | null) => update({ labels: (v ?? []).map((o) => o.value) })}
                  />
                  <RadioGroup
                    name="cairn-label-mode"
                    options={LABEL_MODE_OPTIONS}
                    value={form.labelMode}
                    onChange={(e) => update({ labelMode: e.target.value as MeasureForm['labelMode'] })}
                  />
                  {form.keepLabelsAll.length > 0 ? (
                    <Text size="small" color="color.text.subtlest">
                      Items must also have all of: {form.keepLabelsAll.join(', ')}.
                    </Text>
                  ) : null}
                </Stack>

                <Stack space="space.050">
                  <Label labelFor="cairn-window">Which date puts an item in the reporting period?</Label>
                  <RadioGroup
                    name="cairn-window"
                    options={WINDOW_OPTIONS}
                    value={form.window}
                    onChange={(e) => update({ window: e.target.value as MeasureForm['window'] })}
                  />
                </Stack>
              </>
            )}

            <Stack space="space.100">
              <Inline space="space.100" alignBlock="center">
                <Button isDisabled={busy} onClick={() => void runPreview()}>
                  Preview
                </Button>
                {previewing ? <Spinner size="small" label="Checking Jira" /> : null}
              </Inline>
              {preview ? (
                <Box xcss={softCard}>
                  <Stack space="space.050">
                    <Text>{previewLine(preview)}</Text>
                    <Text size="small" color="color.text.subtlest">
                      {preview.describe}
                    </Text>
                    <SearchLink evidence={{ jql: preview.evidenceJql, url: preview.evidenceUrl }} />
                  </Stack>
                </Box>
              ) : null}
            </Stack>

            {error ? <InlineError error={error} /> : null}
          </Stack>
        </ModalBody>
        <ModalFooter>
          <Button appearance="subtle" isDisabled={busy || !row.isCustom} onClick={() => void reset()}>
            Reset to default
          </Button>
          <Button appearance="subtle" isDisabled={saving} onClick={props.onClose}>
            Cancel
          </Button>
          <Button appearance="primary" isDisabled={busy} onClick={() => void save()}>
            {saving ? 'Saving…' : 'Save'}
          </Button>
        </ModalFooter>
      </Modal>
    </ModalTransition>
  );
}

// ---------------------------------------------------------------------------
// The section
// ---------------------------------------------------------------------------

type Phase =
  | { kind: 'idle' }
  | { kind: 'loading' }
  | { kind: 'error'; error: ApiError }
  | { kind: 'ready'; view: MeasuresView };

export function MeasuresSection(props: {
  epicKey: string;
  call: CallFn;
  /** The panel's own numbers say most required lines are missing: load the measures now, collapsed or not. */
  likelyNudge: boolean;
  /** Called after a measure is saved or reset so the panel can refresh its readiness. */
  onChanged: () => void | Promise<void>;
}) {
  const { epicKey, call } = props;
  const [open, setOpen] = useState(false);
  const [phase, setPhase] = useState<Phase>({ kind: 'idle' });
  const [editing, setEditing] = useState<{ id: string; initial: MetricSource } | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback(async () => {
    setPhase((p) => (p.kind === 'ready' ? p : { kind: 'loading' }));
    const res = await call<MeasuresView>('getMeasures', { epicKey });
    if (!res.ok) return setPhase({ kind: 'error', error: res.error });
    const { ok: _ok, ...rest } = res;
    setPhase({ kind: 'ready', view: rest as MeasuresView });
  }, [epicKey]);

  useEffect(() => {
    if ((open || props.likelyNudge) && phase.kind === 'idle') void load();
  }, [open, props.likelyNudge]);

  const view = phase.kind === 'ready' ? phase.view : null;
  const rows = view?.measures ?? [];
  const nudge = view ? needsMeasureNudge(rows) : false;
  const chips = nudge ? nudgeChips(rows) : [];
  const editingRow = editing ? rows.find((r) => r.id === editing.id) : undefined;

  const saved = (row: MeasureRowView, result: SavedView, wasReset = false) => {
    setEditing(null);
    setNotice(savedText(row.label, result, wasReset));
    void load();
    void props.onChanged();
  };

  return (
    <Stack space="space.100">
      {nudge ? (
        <SectionMessage appearance="information">
          <Stack space="space.100">
            <Text>{NUDGE_TEXT}</Text>
            {chips.length > 0 ? (
              <Inline space="space.100" shouldWrap>
                {chips.map((c) => (
                  <Button
                    key={c.metricId}
                    onClick={() => {
                      setOpen(true);
                      setEditing({ id: c.metricId, initial: c.suggestion.source });
                    }}
                  >
                    {`${c.label}: ${suggestionText(c.suggestion)}`}
                  </Button>
                ))}
              </Inline>
            ) : null}
          </Stack>
        </SectionMessage>
      ) : null}

      {notice ? (
        <SectionMessage appearance="success">
          <Text>{notice}</Text>
        </SectionMessage>
      ) : null}

      <Inline spread="space-between" alignBlock="center" shouldWrap>
        <Inline space="space.100" alignBlock="center">
          <Heading size="small" as="h3">
            Measures
          </Heading>
          {view && customCount(rows) > 0 ? <Badge appearance="primary">{`${customCount(rows)} changed`}</Badge> : null}
        </Inline>
        <Button appearance="subtle" onClick={() => setOpen((o) => !o)}>
          {open ? 'Hide measures' : 'Show measures'}
        </Button>
      </Inline>

      {open ? (
        phase.kind === 'loading' || phase.kind === 'idle' ? (
          <Inline space="space.100" alignBlock="center">
            <Spinner size="small" label="Loading measures" />
            <Text color="color.text.subtle">Reading how each number is counted…</Text>
          </Inline>
        ) : phase.kind === 'error' ? (
          <Stack space="space.100">
            <InlineError error={phase.error} />
            <Inline>
              <Button iconBefore="retry" onClick={() => void load()}>
                Retry
              </Button>
            </Inline>
          </Stack>
        ) : rows.length === 0 ? (
          <Text color="color.text.subtle">This epic has no measures yet. Set up a funder first.</Text>
        ) : (
          <Stack space="space.100">
            <Text size="small" color="color.text.subtlest">
              Each number on a report comes from a Jira search. Change a measure to point it at your own labels, types or fields.
            </Text>
            {rows.map((r) => (
              <Box key={r.id} xcss={softCard}>
                <Stack space="space.100">
                  <Inline spread="space-between" alignBlock="center" shouldWrap>
                    <Inline space="space.100" alignBlock="center" shouldWrap>
                      <Text weight="bold">{r.label}</Text>
                      <Lozenge appearance={r.status === 'ok' ? 'success' : 'removed'}>{r.status === 'ok' ? 'Has data' : 'Missing'}</Lozenge>
                      {r.isCustom ? <Lozenge appearance="new">Changed</Lozenge> : null}
                    </Inline>
                    <Text weight="bold">{measureValueText(r)}</Text>
                  </Inline>
                  <Text size="small" color="color.text.subtle">
                    {r.describe}
                  </Text>
                  <Inline space="space.100" alignBlock="center">
                    <Button onClick={() => setEditing({ id: r.id, initial: r.source })}>Change</Button>
                    <SearchLink evidence={{ jql: r.evidenceJql, url: r.evidenceUrl }} />
                  </Inline>
                </Stack>
              </Box>
            ))}
          </Stack>
        )
      ) : null}

      {view && editing && editingRow ? (
        <ChangeMeasure
          key={editing.id}
          epicKey={epicKey}
          row={editingRow}
          scan={view.scan}
          initial={editing.initial}
          call={call}
          onClose={() => setEditing(null)}
          onSaved={saved}
        />
      ) : null}
    </Stack>
  );
}
