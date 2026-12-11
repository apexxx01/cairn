/**
 * "Add a funder": the dialog and the list of funders the user added. UI Kit only. Rendered by the setup form in
 * panel.tsx, right under the funder picker; it does not render itself.
 *
 * States: empty (nothing added yet: one calm sentence and the button), list, dialog (editing, errors per field,
 * saving, server error), added / removed notices, remove confirmation, at the limit.
 */
import React, { useState } from 'react';
import {
  Box,
  Button,
  Checkbox,
  Inline,
  Label,
  Modal,
  ModalBody,
  ModalFooter,
  ModalHeader,
  ModalTitle,
  ModalTransition,
  SectionMessage,
  Select,
  Spinner,
  Stack,
  Text,
  TextArea,
  Textfield,
} from '@forge/react';
import { errorHint } from './copy';
import type { ApiError, ProfileOption } from './copy';
import type { CallFn } from './measures';
import {
  ADD_BUTTON,
  ADD_INTRO,
  ADD_QUESTION,
  ADD_TITLE,
  CANCEL_LABEL,
  EMPTY_NOTE,
  MEASURES_EMPTY,
  MEASURES_HELP,
  MEASURES_LABEL,
  MEASURES_PLACEHOLDER,
  NAME_HELP,
  NAME_LABEL,
  NAME_PLACEHOLDER,
  QUESTIONS_HELP,
  QUESTIONS_LABEL,
  QUESTION_PLACEHOLDER,
  REQUIRED_HELP,
  REQUIRED_LABEL,
  SAVING_LABEL,
  SUBMIT_LABEL,
  WORDING_LABEL,
  YOURS_HEADING,
  addQuestion,
  addedNotice,
  canAddMore,
  countText,
  customProfiles,
  describeFunder,
  emptyForm,
  formProblems,
  libraryLabel,
  libraryNote,
  limitNote,
  limits,
  measureOptions,
  removeAsk,
  removeQuestion,
  removedNotice,
  setQuestion,
  setRequired,
  setWording,
  toPayload,
  withChosen,
} from './funders-copy';
import type { FunderForm } from './funders-copy';
import { softCard } from './styles';

type Opt = { label: string; value: string };

function ServerError({ error }: { error: ApiError }) {
  return (
    <SectionMessage appearance="error" title={error.message}>
      <Text>{errorHint(error)}</Text>
    </SectionMessage>
  );
}

const Problem = ({ text }: { text: string | null | undefined }) => (text ? <Text color="color.text.danger">{text}</Text> : null);

// ---------------------------------------------------------------------------
// The dialog
// ---------------------------------------------------------------------------

// Text fields here are uncontrolled (defaultValue): the browser keeps what the person types and Cairn only reads it.
// A controlled value round-trips every keystroke through Forge and drops characters typed quickly.
function AddFunderDialog(props: {
  existing: ProfileOption[];
  call: CallFn;
  onClose: () => void;
  onAdded: (funder: { id: string; name: string }) => void;
}) {
  const { call } = props;
  const options: Opt[] = measureOptions();
  const [form, setForm] = useState<FunderForm>(emptyForm);
  const [touched, setTouched] = useState(false);
  // Bumped on every question removal so the question boxes remount: they are uncontrolled (defaultValue), so a box kept by index would show the removed question's text.
  const [boxRev, setBoxRev] = useState(0);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);

  const problems = formProblems(form, props.existing);
  const shown = touched ? problems : null;
  const edit = (next: FunderForm) => {
    setForm(next);
    setError(null);
  };

  const submit = async () => {
    setTouched(true);
    if (problems.count > 0) return;
    setSaving(true);
    setError(null);
    const res = await call<{ funder: { id: string; name: string } }>('createFunder', toPayload(form));
    setSaving(false);
    if (!res.ok) return setError(res.error);
    props.onAdded({ id: res.funder.id, name: res.funder.name });
  };

  return (
    <ModalTransition>
      <Modal onClose={saving ? () => undefined : props.onClose} width="medium">
        <ModalHeader>
          <ModalTitle>{ADD_TITLE}</ModalTitle>
        </ModalHeader>
        <ModalBody>
          <Stack space="space.200">
            <Text color="color.text.subtle">{ADD_INTRO}</Text>

            <Stack space="space.050">
              <Label labelFor="cairn-funder-name">{NAME_LABEL}</Label>
              <Textfield
                id="cairn-funder-name"
                defaultValue={form.name}
                maxLength={limits.name + 20}
                placeholder={NAME_PLACEHOLDER}
                isInvalid={!!shown?.name}
                onChange={(e) => edit({ ...form, name: e.target.value })}
              />
              <Text size="small" color="color.text.subtlest">
                {NAME_HELP}
              </Text>
              <Problem text={shown?.name} />
            </Stack>

            <Stack space="space.100">
              <Stack space="space.050">
                <Label labelFor="cairn-funder-measures">{MEASURES_LABEL}</Label>
                <Select
                  inputId="cairn-funder-measures"
                  isMulti
                  options={options}
                  value={form.measures.map((m) => options.find((o) => o.value === m.metricId) ?? { label: libraryLabel(m.metricId), value: m.metricId })}
                  placeholder={MEASURES_PLACEHOLDER}
                  onChange={(v: Opt[] | null) => edit(withChosen(form, (v ?? []).map((o) => o.value)))}
                />
                <Text size="small" color="color.text.subtlest">
                  {MEASURES_HELP}
                </Text>
                {form.measures.length === 0 ? <Text color="color.text.subtle">{MEASURES_EMPTY}</Text> : null}
                <Problem text={shown?.measures} />
              </Stack>

              {form.measures.map((m) => (
                <Box key={m.metricId} xcss={softCard}>
                  <Stack space="space.100">
                    <Stack space="space.025">
                      <Text weight="bold">{libraryLabel(m.metricId)}</Text>
                      <Text size="small" color="color.text.subtlest">
                        {libraryNote(m.metricId)}
                      </Text>
                    </Stack>
                    <Stack space="space.050">
                      <Label labelFor={`cairn-wording-${m.metricId}`}>{WORDING_LABEL}</Label>
                      <Textfield
                        id={`cairn-wording-${m.metricId}`}
                        defaultValue={m.label}
                        maxLength={limits.label + 20}
                        placeholder={libraryLabel(m.metricId)}
                        isInvalid={!!shown?.wording[m.metricId]}
                        onChange={(e) => edit(setWording(form, m.metricId, e.target.value))}
                      />
                      <Problem text={shown?.wording[m.metricId]} />
                    </Stack>
                    <Checkbox
                      label={REQUIRED_LABEL}
                      isChecked={m.required}
                      onChange={(e) => edit(setRequired(form, m.metricId, !!e.target.checked))}
                    />
                  </Stack>
                </Box>
              ))}
              {form.measures.length > 0 ? (
                <Text size="small" color="color.text.subtlest">
                  {REQUIRED_HELP}
                </Text>
              ) : null}
            </Stack>

            <Stack space="space.100">
              <Stack space="space.025">
                <Text weight="bold">{QUESTIONS_LABEL}</Text>
                <Text size="small" color="color.text.subtlest">
                  {QUESTIONS_HELP}
                </Text>
              </Stack>
              {form.questions.map((q, i) => (
                <Stack key={`q-${boxRev}-${i}`} space="space.050">
                  <Label labelFor={`cairn-question-${i}`}>{`Question ${i + 1}`}</Label>
                  <TextArea
                    id={`cairn-question-${i}`}
                    defaultValue={q}
                    minimumRows={2}
                    maxLength={limits.question + 50}
                    placeholder={QUESTION_PLACEHOLDER}
                    isInvalid={!!shown?.questions[i]}
                    onChange={(e) => edit(setQuestion(form, i, e.target.value))}
                  />
                  <Inline spread="space-between" alignBlock="center">
                    <Text size="small" color={q.length > limits.question ? 'color.text.danger' : 'color.text.subtlest'}>
                      {`${q.length} of ${limits.question} characters`}
                    </Text>
                    <Button appearance="subtle" onClick={() => {
                        edit(removeQuestion(form, i));
                        setBoxRev((r) => r + 1);
                      }}>
                      Remove
                    </Button>
                  </Inline>
                  <Problem text={shown?.questions[i]} />
                </Stack>
              ))}
              <Problem text={shown?.questions[-1]} />
              <Inline space="space.100" alignBlock="center">
                <Button isDisabled={form.questions.length >= limits.questions} onClick={() => edit(addQuestion(form))}>
                  {ADD_QUESTION}
                </Button>
                <Text size="small" color="color.text.subtlest">
                  {countText(form.questions.length, limits.questions)}
                </Text>
              </Inline>
            </Stack>

            {touched && problems.count > 0 ? <Text color="color.text.danger">Fix the highlighted parts, then add the funder.</Text> : null}
            {error ? <ServerError error={error} /> : null}
          </Stack>
        </ModalBody>
        <ModalFooter>
          <Inline space="space.100" alignBlock="center">
            {saving ? <Spinner size="small" label={SAVING_LABEL} /> : null}
            <Button appearance="subtle" isDisabled={saving} onClick={props.onClose}>
              {CANCEL_LABEL}
            </Button>
            <Button appearance="primary" isDisabled={saving} onClick={() => void submit()}>
              {SUBMIT_LABEL}
            </Button>
          </Inline>
        </ModalFooter>
      </Modal>
    </ModalTransition>
  );
}

// ---------------------------------------------------------------------------
// Under the funder picker
// ---------------------------------------------------------------------------

export function FundersSection(props: {
  profiles: ProfileOption[];
  call: CallFn;
  /** A funder was added: the form should pick it. */
  onAdded: (funder: { id: string; name: string }) => void;
  /** A funder was removed: the form should stop offering it. */
  onRemoved: (id: string) => void;
  /** Reload the card's state so the picker lists the change. */
  onChanged: () => Promise<void>;
}) {
  const { call } = props;
  const mine = customProfiles(props.profiles);
  const [open, setOpen] = useState(false);
  const [confirming, setConfirming] = useState<string | null>(null);
  const [removing, setRemoving] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<ApiError | null>(null);

  const remove = async (p: ProfileOption) => {
    setRemoving(p.id);
    setError(null);
    setNotice(null);
    const res = await call('deleteFunder', { funderId: p.id });
    setRemoving(null);
    setConfirming(null);
    if (!res.ok) return setError(res.error);
    props.onRemoved(p.id);
    setNotice(removedNotice(p.shortName));
    await props.onChanged();
  };

  return (
    <Stack space="space.100">
      {notice ? (
        <SectionMessage appearance="success">
          <Text>{notice}</Text>
        </SectionMessage>
      ) : null}
      {error ? (
        <SectionMessage appearance="warning" title={error.message}>
          <Text>{errorHint(error)}</Text>
        </SectionMessage>
      ) : null}

      {mine.length === 0 ? (
        <Text size="small" color="color.text.subtlest">
          {EMPTY_NOTE}
        </Text>
      ) : (
        <Stack space="space.075">
          <Text size="small" weight="bold" color="color.text.subtle">
            {YOURS_HEADING}
          </Text>
          {mine.map((p) => (
            <Inline key={p.id} spread="space-between" alignBlock="center" shouldWrap>
              <Stack space="space.0">
                <Text weight="bold">{p.shortName}</Text>
                <Text size="small" color="color.text.subtlest">
                  {describeFunder(p)}
                </Text>
              </Stack>
              {confirming === p.id ? (
                <Inline space="space.100" alignBlock="center" shouldWrap>
                  <Text size="small">{removeAsk(p.shortName)}</Text>
                  <Button appearance="danger" isDisabled={removing === p.id} onClick={() => void remove(p)}>
                    Remove
                  </Button>
                  <Button appearance="subtle" isDisabled={removing === p.id} onClick={() => setConfirming(null)}>
                    Keep
                  </Button>
                  {removing === p.id ? <Spinner size="small" label="Removing" /> : null}
                </Inline>
              ) : (
                <Button
                  appearance="subtle"
                  onClick={() => {
                    setError(null);
                    setNotice(null);
                    setConfirming(p.id);
                  }}
                >
                  Remove
                </Button>
              )}
            </Inline>
          ))}
        </Stack>
      )}

      <Inline space="space.100" alignBlock="center" shouldWrap>
        <Button
          isDisabled={!canAddMore(props.profiles)}
          onClick={() => {
            setNotice(null);
            setError(null);
            setOpen(true);
          }}
        >
          {ADD_BUTTON}
        </Button>
        {!canAddMore(props.profiles) ? (
          <Text size="small" color="color.text.subtlest">
            {limitNote}
          </Text>
        ) : null}
      </Inline>

      {open ? (
        <AddFunderDialog
          existing={mine}
          call={call}
          onClose={() => setOpen(false)}
          onAdded={(f) => {
            setOpen(false);
            setNotice(addedNotice(f.name));
            props.onAdded(f);
            void props.onChanged();
          }}
        />
      ) : null}
    </Stack>
  );
}
