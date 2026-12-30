import { style, systemColor } from 'one'
import { column, fill, quietScroll, row, scrollX, singleLine, textSize } from '~/interface/layout'
import { OverflowStrip } from '~/interface/OverflowStrip'
import { memo, useEffect, useMemo, useState, type ComponentProps, type ReactNode } from "react";
import { useLatestRef } from "./useStableCallback";
import { Dialog } from "~/ui/Dialog";
import { DialogField } from "~/ui/DialogField";
import { MachineAdmissionNotice } from "./mobile/MachineStatusIndicators";
import { MachineChip } from "./mobile/MachineChip";
import { MOBILE_CREATE_SHEET } from "./createSheetPresentation";
import { FolderBrowser } from "./FolderBrowser";
import {
  NativeActionRow,
  NativeChoice,
  NativeDisclosure,
  NativeForm,
  NativeNote,
  NativePair,
  NativeSection,
  NativeSlider,
  NativeTextField,
  NativeToggle,
} from "~/ui/NativeChoice";
import { LaunchModelColumns } from "./LaunchModelColumns";
import { LaunchFallbackStack } from "./LaunchFallbackStack";
import { useNewChatAdvancedPref, writeNewChatAdvancedPref } from "./newChatAdvancedPref";
import { LaunchWhoPicker } from "./LaunchWhoPicker";
import { compactEffortLabel, type WhoFallbackEntry, type WhoMode } from "~/features/tm/launchWho";
import { recordSpawnMachineUse, useSpawnMachineRecents } from "~/features/tm/spawnMachineRecents";
import { machineLaunchNotice, orderMachineCards, type MachineCardOption, type MachineLaunchNotice } from "~/features/launch/machinePicker";
import { IS_MACOS } from "~/features/tm/platform";
import type { ApiAgentCatalog, ApiHandoffFidelity } from "~/features/tm/api";
import type { HandoffMode } from "./mobile/overview/constants";
import { NO_PROJECT, type LaunchCheckout } from '~/features/launch/launchCheckout'
import { modelChoice, parseWhoChoice, type ChooseLaunch, type LaunchChoices, type LaunchField, type LaunchFieldId } from '~/features/launch/launchFields'

const messageInput = style({
  flex: 1,
  minWidth: 0,
  minHeight: 76,
  maxHeight: 200,
  padding: '9px 10px',
  border: 0,
  outline: 0,
  backgroundColor: 'transparent',
  color: 'var(--color12)',
  fontFamily: 'var(--f-family)',
  fontSize: 14,
  lineHeight: '20px',
  fieldSizing: 'content',
})

const edgeScroll = style(scrollX, quietScroll)
const EDGE_OUTSET = 16
const edgeFadeBox = { marginInline: -EDGE_OUTSET }
// the sheet's header row already carries the form's leading inset; the scroller's
// outset (16) is given back so a chip's edge sits on the rows' leading edge.
const edgeScrollContent = style(row, {
  paddingRight: 16,
  paddingLeft: 16,
  gap: 8,
  alignItems: 'center',
})


function EdgeScroll({ children }: { children: ReactNode }) {
  return (
    <OverflowStrip fade={EDGE_OUTSET} style={edgeFadeBox}>
      <div {...edgeScroll}>
        <div {...edgeScrollContent}>{children}</div>
      </div>
    </OverflowStrip>
  );
}

// the iPhone sheet's machine row: the dashboard's machine chips behind an Auto chip. Auto leaves the
// choice to placement; a machine with no checkout of the project is a dimmed, unpressable chip.
function MachinePicker({
  machines,
  selectedMachineId,
  auto,
  onMachineChange,
  flash,
}: {
  machines: MachineCardOption[];
  selectedMachineId?: string;
  auto: boolean;
  onMachineChange?: (id: string | undefined) => void;
  flash?: boolean;
}) {
  return (
    <EdgeScroll>
      <MachineChip
        machine={{ label: "Auto" }}
        selected={auto}
        flash={flash}
        flat
        onPress={() => onMachineChange?.(undefined)}
        description="Lets placement choose the machine"
      />
      {machines.map((machine) => (
        <MachineChip
          key={machine.id}
          machine={machine}
          selected={!auto && machine.id === selectedMachineId}
          flash={flash}
          flat
          disabled={machine.disabled}
          onPress={() => onMachineChange?.(machine.id)}
          description={machine.detail}
        />
      ))}
    </EdgeScroll>
  );
}

// a menu's rows for one launch field
const choices = (field: LaunchField | undefined) =>
  (field?.options ?? []).map(({ id, label, disabled }) => ({ value: id, label, disabled }));

const NewSessionDialogView = memo(function NewSessionDialog({
  open,
  catalog,
  choices: { fields, compact, routeMessage, routable },
  choose,
  mic,
  micNote,
  whoMode,
  onWhoModeChange,
  onProviderChange,
  creating,
  error,
  profilesError,
  createTree = false,
  canCreateTree = false,
  checkout,
  branch = "",
  path = "",
  launchContext = "fresh",
  hasSource = false,
  sourceSlug,
  child = false,
  onLaunchContextChange,
  name,
  onNameChange,
  fallbacks = [],
  onFallbacksChange,
  onAddFallback,
  handoffMode,
  onHandoffModeChange,
  machines,
  machineNotice,
  selectedMachineId,
  autoMachine = false,
  onMachineChange,
  onOpenChange,
  onClosed,
  onCreateTreeChange,
  onBranchChange,
  onPathChange,
  onCreate,
}: {
  open: boolean;
  catalog: ApiAgentCatalog;
  // every launch setting that is a choice, and the one way to change any of them
  choices: LaunchChoices;
  choose: ChooseLaunch;
  // sets the choices from speech; absent without a decision model or a microphone
  mic?: { phase: 'idle' | 'listening' | 'filling'; flash: readonly LaunchFieldId[]; press: () => void };
  micNote?: string;
  whoMode: WhoMode;
  onWhoModeChange: (mode: WhoMode) => void;
  onProviderChange: (provider: string) => void;
  creating: boolean;
  error?: string;
  profilesError?: string;
  createTree?: boolean;
  canCreateTree?: boolean;
  checkout?: LaunchCheckout;
  branch?: string;
  path?: string;
  launchContext?: "fresh" | ApiHandoffFidelity;
  hasSource?: boolean;
  sourceSlug?: string;
  // a child launches under its source chat rather than handing it off
  child?: boolean;
  onLaunchContextChange?: (context: "fresh" | ApiHandoffFidelity) => void;
  name?: string;
  onNameChange?: (name: string) => void;
  fallbacks?: readonly WhoFallbackEntry[];
  onFallbacksChange: (entries: WhoFallbackEntry[]) => void;
  onAddFallback: () => void;
  handoffMode?: HandoffMode;
  onHandoffModeChange?: (mode: HandoffMode) => void;
  // the network machines this session can run on
  machines?: MachineCardOption[];
  machineNotice?: MachineLaunchNotice & { label?: string };
  selectedMachineId?: string;
  // no machine chosen: placement picks one
  autoMachine?: boolean;
  onMachineChange?: (id: string | undefined) => void;
  onOpenChange: (open: boolean) => void;
  onClosed?: () => void;
  onCreateTreeChange?: (createTree: boolean) => void;
  onBranchChange?: (branch: string) => void;
  onPathChange?: (path: string) => void;
  onCreate: (message: string) => void;
}) {
  const machineRecents = useSpawnMachineRecents();
  const [message, setMessage] = useState("");
  const [browsingFolder, setBrowsingFolder] = useState(false);
  const advancedOpen = useNewChatAdvancedPref();
  const inFallbackMode = fallbacks.length > 1;
  const hasHandoff = launchContext !== "fresh";
  const { project, checkout: checkoutField, shell, who, effort, account, speed, approval } = fields;
  const orderedMachines = useMemo(
    () => orderMachineCards(machines ?? [], machineRecents),
    [machineRecents, machines],
  );
  const canCreate = !creating
    && machineNotice?.status !== 'deny'
    && (!createTree || branch.trim().length > 0)
    && routable;
  const createActionLabel = hasHandoff ? "Handoff" : handoffMode === "replace" ? "Replace" : "Create";
  const creatingActionLabel = hasHandoff ? "Handing off…" : "Creating…";

  useEffect(() => {
    if (open) setMessage("");
  }, [open]);

  const flashes = (id: LaunchFieldId) => !!mic?.flash.includes(id);
  // the row for one field, drawn as that field's own control
  const choiceRow = (id: LaunchFieldId, look?: { menu?: boolean; segmented?: boolean; label?: string }) => {
    const field = fields[id];
    if (!field) return null;
    const { label = field.label, ...rest } = look ?? {};
    return (
      <NativeChoice
        label={label}
        options={choices(field)}
        selection={field.value}
        onSelect={(value) => choose(id, value)}
        flash={flashes(id)}
        {...rest}
      />
    );
  };

  const chosenWho = who?.value ? parseWhoChoice(who.value) : undefined;
  const groupOptions = (who?.options ?? []).filter((option) => 'group' in parseWhoChoice(option.id));
  const modelOptions = (who?.options ?? []).flatMap((option) => {
    const choice = parseWhoChoice(option.id);
    return 'provider' in choice ? [{ ...option, ...choice }] : [];
  });
  const provider = chosenWho && 'provider' in chosenWho ? chosenWho.provider : modelOptions[0]?.provider ?? "";
  const model = chosenWho && 'provider' in chosenWho ? chosenWho.model : undefined;
  const providers = [...new Map(modelOptions.map((option) => [
    option.provider, { id: option.provider, label: option.detail ?? option.provider, disabled: option.disabled },
  ])).values()];
  const hasGroups = groupOptions.length > 0;
  const groupPreview = whoMode === "group" ? groupOptions.find((option) => option.id === who?.value)?.detail : undefined;
  const whoModeOptions = [
    ...(hasGroups ? [{ value: "group", label: "Group" }] : []),
    { value: "model", label: "Model" },
  ];
  const harnessRow = choiceRow('harness');
  const profileRow = choiceRow('profile', { menu: true });
  const compactRow = compact ? (
    <NativeSlider
      label="Compact at"
      valueLabel={`${Math.round(compact.value / 1000)}k tokens`}
      value={compact.value}
      min={compact.min}
      max={compact.max}
      step={compact.step}
      minLabel={`${compact.min / 1000}k`}
      maxLabel={`${compact.max / 1000}k`}
      onChange={(value) => choose('compactAt', String(Math.round(value / compact.step) * compact.step))}
    />
  ) : null;

  const branchMissing = createTree && !branch.trim();

  const contextOptions = useMemo(
    () => [
      { value: "fresh" as const, label: "Fresh" },
      { value: "summary" as const, label: "Summary", disabled: !hasSource },
      { value: "full" as const, label: "Transcript", disabled: !hasSource },
    ],
    [hasSource],
  );
  const modeOptions = useMemo(
    () => [
      { value: "additional", label: "New" },
      { value: "replace", label: "Replace", disabled: !hasSource },
    ],
    [hasSource],
  );
  const isHandoffSheet = hasHandoff && hasSource;
  const sheetTitle = child ? "New child session" : isHandoffSheet ? "Handoff" : "New chat";
  const sheetSubtitle = !sourceSlug ? undefined : child ? `under ${sourceSlug}` : isHandoffSheet ? `from ${sourceSlug}` : undefined;
  const workspaceLabel = MOBILE_CREATE_SHEET
    ? project?.options.find((option) => option.id === project.value)?.label
    : undefined;
  const titleMenu = MOBILE_CREATE_SHEET && project?.options.some(
    (option) => !option.disabled && option.id !== project.value,
  ) ? {
    options: choices(project).filter((option) => !option.disabled || option.value === project.value),
    selection: project.value,
    onSelect: (id: string) => {
      if (id !== project.value) choose('project', id);
    },
  } : undefined;
  const worktreeToggle = (
    <NativeToggle
      label={shell ? "Worktree" : "New worktree"}
      isOn={createTree}
      disabled={!canCreateTree}
      onChange={(next) => onCreateTreeChange?.(next)}
    />
  );
  // a chosen folder runs on this machine, so the browser lists its folders
  const selfMachineId = machines?.find((machine) => machine.isSelf)?.id;
  const folderRow = checkout?.folder !== undefined ? (
    <NativeActionRow
      label={checkout.folder === NO_PROJECT.folder ? 'Home' : checkout.folder.split('/').filter(Boolean).pop() || 'Choose Folder…'}
      systemImage="folder"
      onPress={() => setBrowsingFolder(true)}
    />
  ) : null;
  const folderBrowser = browsingFolder && checkout && selfMachineId ? (
    <FolderBrowser
      machineId={selfMachineId}
      initialPath={checkout.folder?.trim() || checkout.defaultTree?.path}
      onChoose={(folder) => {
        setBrowsingFolder(false);
        checkout.useFolder(folder);
      }}
      onCancel={() => setBrowsingFolder(false)}
    />
  ) : null;
  const shellRow = choiceRow('shell', { menu: true });
  const whereRows = checkout?.defaultTree ? (
    <>
      {shellRow}
      <NativeChoice
        label="Checkout"
        options={choices(checkoutField)}
        selection={checkoutField?.value}
        onSelect={(id) => {
          if (id === 'folder') setBrowsingFolder(true)
          else choose('checkout', id)
        }}
        flash={flashes('checkout')}
        menu
      />
      {createTree ? (
        <>
          {choiceRow('base', { menu: true })}
          <NativeTextField prompt="Branch" text={branch} onChange={(next) => onBranchChange?.(next)} />
        </>
      ) : folderRow}
    </>
  ) : (
    <>
      {checkout?.folder === NO_PROJECT.folder ? shellRow : shellRow ? <NativePair>{shellRow}{worktreeToggle}</NativePair> : worktreeToggle}
      {createTree ? (
        <>
          <NativeTextField prompt="Branch" text={branch} onChange={(next) => onBranchChange?.(next)} />
          <NativeTextField prompt="Path (optional)" text={path} onChange={(next) => onPathChange?.(next)} />
        </>
      ) : folderRow}
    </>
  );
  const footer = profilesError || error || (branchMissing ? "Enter a branch name." : routeMessage);
  // where and who share one untitled group; only an ordered fallback list needs its own titled group.
  const nativeBody = MOBILE_CREATE_SHEET ? (
    <NativeForm
      plain
      header={orderedMachines.length ? {
        height: 48,
        content: (
          <MachinePicker
            machines={orderedMachines}
            selectedMachineId={selectedMachineId}
            auto={autoMachine}
            onMachineChange={onMachineChange}
            flash={flashes('machine')}
          />
        ),
      } : undefined}
    >
      {micNote ? <NativeSection><NativeNote text={micNote} multiline /></NativeSection> : null}
      {machineNotice ? (
        <NativeSection>
          <NativeNote
            text={machineNotice.label ? `${machineNotice.label}: ${machineNotice.reason}` : machineNotice.reason}
            warning={machineNotice.status === 'warn'}
            multiline
          />
        </NativeSection>
      ) : null}
      {inFallbackMode ? <NativeSection hideRowSeparators>{whereRows}</NativeSection> : null}
      <NativeSection hideRowSeparators title={inFallbackMode ? "Try in order" : undefined} footer={footer}>
        {inFallbackMode ? (
          <>
            <LaunchFallbackStack catalog={catalog} entries={fallbacks} onChange={onFallbacksChange} onAdd={onAddFallback} />
            {profileRow}
          </>
        ) : (
          <>
            {whoModeOptions.length > 1 ? (
              <NativeChoice
                options={whoModeOptions}
                selection={whoMode}
                onSelect={(value) => onWhoModeChange(value as WhoMode)}
                segmented
                hideRowSeparators
              />
            ) : null}
            {whoMode === "group" && hasGroups ? (
              <>
                <NativePair>
                  <NativeChoice
                    label="Size"
                    options={groupOptions.map(({ id, label, disabled }) => ({ value: id, label, disabled }))}
                    selection={who?.value}
                    onSelect={(id) => choose('who', id)}
                    flash={flashes('who')}
                    menu
                  />
                  {choiceRow('effort', { menu: true })}
                </NativePair>
                {groupPreview ? <NativeNote text={groupPreview} /> : null}
              </>
            ) : null}
            {whoMode === "model" ? (
              <LaunchModelColumns
                providers={providers}
                selectedProviderId={provider}
                onSelectProvider={onProviderChange}
                models={modelOptions.filter((option) => option.provider === provider && option.model)
                  .map((option) => ({ id: option.model!, label: option.label }))}
                selectedModelId={model}
                onSelectModel={(id) => choose('who', modelChoice(provider, id))}
                efforts={(effort?.options ?? []).map(({ id, label }) => ({ id, label: compactEffortLabel(id, label) }))}
                selectedEffortId={effort?.value}
                onSelectEffort={(id) => choose('effort', id ?? "")}
                accounts={account?.options ?? []}
                selectedAccountId={account?.value}
                onSelectAccount={(id) => choose('account', id)}
                flash={{ who: flashes('who'), effort: flashes('effort'), account: flashes('account') }}
              />
            ) : null}
            {whereRows}
            {profileRow}
            {harnessRow}
            {choiceRow('speed')}
            {choiceRow('approval', { menu: true })}
            {compactRow}
            <NativeActionRow label="Add fallback" systemImage="plus" onPress={onAddFallback} />
          </>
        )}
      </NativeSection>
      {hasSource ? (
        <NativeSection hideRowSeparators title="Context">
          <NativeChoice
            options={contextOptions}
            selection={launchContext}
            onSelect={(value) => onLaunchContextChange?.(value as "fresh" | ApiHandoffFidelity)}
            segmented
          />
          <NativeChoice
            label="Chat"
            options={modeOptions}
            selection={handoffMode ?? "additional"}
            onSelect={(value) => onHandoffModeChange?.(value as HandoffMode)}
            segmented
          />
        </NativeSection>
      ) : null}
      <NativeSection hideRowSeparators>
        {onNameChange ? <NativeTextField prompt="Name (optional)" text={name ?? ""} onChange={onNameChange} /> : null}
        {choiceRow('task', { menu: true })}
      </NativeSection>
    </NativeForm>
  ) : null;

  const submit = () => {
    if (!canCreate) return;
    if (selectedMachineId) recordSpawnMachineUse(selectedMachineId);
    onCreate(message.trim());
  };
  // the message and the two decisions most chats need come first; every other
  // launch option waits behind Advanced, which stays open once opened.
  const desktopBody = MOBILE_CREATE_SHEET ? null : (
    <NativeForm>
      <DialogField>
        <textarea
          className={`${messageInput.className} tm-form-message`}
          aria-label="Message"
          placeholder="What should it work on?"
          rows={3}
          value={message}
          onChange={(event) => setMessage(event.currentTarget.value)}
          onKeyDown={(event) => {
            if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
            event.preventDefault();
            if (message.trim()) submit();
          }}
        />
      </DialogField>
      <NativeSection footer={footer}>
        {choiceRow('project', { menu: true })}
        {machineNotice ? <MachineAdmissionNotice notice={machineNotice} /> : null}
        {profileRow}
        {inFallbackMode ? (
          <LaunchFallbackStack catalog={catalog} entries={fallbacks} onChange={onFallbacksChange} onAdd={onAddFallback} />
        ) : whoMode === "group" && hasGroups ? (
          <NativeChoice
            label="Group"
            options={groupOptions.map(({ id, label, detail, disabled }) => ({ value: id, label, subtitle: detail, disabled }))}
            selection={who?.value}
            onSelect={(id) => choose('who', id)}
            menu
          />
        ) : (
          <LaunchWhoPicker
            who={who}
            effort={effort}
            speed={speed}
            approval={approval}
            onChoose={choose}
          />
        )}
        {groupPreview && !inFallbackMode ? <NativeNote text={groupPreview} /> : null}
      </NativeSection>
      <NativeDisclosure label="Advanced" isExpanded={advancedOpen} onExpandedChange={writeNewChatAdvancedPref}>
        {orderedMachines.length > 1 ? (
          <>
            <NativeChoice
              label="Machine"
              options={orderedMachines.map((item) => {
                const notice = machineLaunchNotice(item);
                return {
                  value: item.id,
                  label: item.label,
                  disabled: item.disabled,
                  subtitle: notice && <MachineAdmissionNotice notice={notice} inline />,
                };
              })}
              selection={selectedMachineId}
              onSelect={(id) => choose('machine', id)}
              menu
              showDisabled
            />
            {IS_MACOS ? orderedMachines.map((item) => {
              const notice = item.id !== selectedMachineId && machineLaunchNotice(item);
              return notice ? <MachineAdmissionNotice key={item.id} notice={{ ...notice, label: item.label }} /> : null;
            }) : null}
          </>
        ) : null}
        {shellRow}
        <NativeToggle
          label="Work on a new branch"
          isOn={createTree}
          disabled={!canCreateTree}
          onChange={(next) => onCreateTreeChange?.(next)}
        />
        {createTree ? (
          <>
            <NativeTextField prompt="Branch" text={branch} onChange={(next) => onBranchChange?.(next)} />
            <NativeTextField prompt="Folder (optional)" text={path} onChange={(next) => onPathChange?.(next)} />
          </>
        ) : null}
        {whoModeOptions.length > 1 && !inFallbackMode ? (
          <NativeChoice
            label="Run as"
            options={whoModeOptions}
            selection={whoMode}
            onSelect={(value) => onWhoModeChange(value as WhoMode)}
            segmented
          />
        ) : null}
        {whoMode === "group" && hasGroups ? choiceRow('effort', { segmented: true }) : null}
        {choiceRow('account', { menu: true })}
        {harnessRow}
        {compactRow}
        {hasSource ? (
          <>
            <NativeChoice
              label="Context"
              options={contextOptions}
              selection={launchContext}
              onSelect={(value) => onLaunchContextChange?.(value as "fresh" | ApiHandoffFidelity)}
              segmented
            />
            <NativeChoice
              label="Chat"
              options={modeOptions}
              selection={handoffMode ?? "additional"}
              onSelect={(value) => onHandoffModeChange?.(value as HandoffMode)}
              segmented
            />
          </>
        ) : null}
        {choiceRow('task', { menu: true })}
        {inFallbackMode ? null : (
          <NativeActionRow label="Add fallback" systemImage="plus" onPress={onAddFallback} />
        )}
      </NativeDisclosure>
    </NativeForm>
  );

  return (
    <>
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      onClosed={onClosed}
      title={workspaceLabel ? `${isHandoffSheet ? "Handoff: " : ""}${workspaceLabel}` : sheetTitle}
      subtitle={sheetSubtitle}
      width={480}
      nativeSheet={MOBILE_CREATE_SHEET ? {
        titleMenu,
        action: mic && {
          label: mic.phase === 'listening' ? 'Stop and fill in the options' : 'Say the options',
          systemImage: mic.phase === 'listening' ? 'stop.fill' : 'mic',
          live: mic.phase === 'listening',
          disabled: mic.phase === 'filling',
          testID: 'launch-mic',
          onPress: mic.press,
        },
      } : undefined}
      closeLabel="Cancel new session"
      secondary={{ label: "Cancel", disabled: creating, onPress: () => onOpenChange(false) }}
      primary={{
        label: creating ? creatingActionLabel : createActionLabel,
        disabled: !canCreate,
        onPress: submit,
      }}
    >
      {MOBILE_CREATE_SHEET ? nativeBody : desktopBody}
    </Dialog>
    {folderBrowser}
    </>
  );
}, sameWhileClosed)

// a closed dialog shows nothing and every effect above is gated on `open`, so
// prop churn while it stays closed must not rebuild the sheet body. the mobile
// overview re-renders on every chat switch with fresh callbacks, which made the
// two closed dialogs it mounts rebuild ~500 elements per switch.
function sameWhileClosed(prev: { open: boolean }, next: { open: boolean }) {
  if (!prev.open && !next.open) return true;
  const prevProps = prev as Record<string, unknown>;
  const nextProps = next as Record<string, unknown>;
  const keys = Object.keys(nextProps);
  return (
    keys.length === Object.keys(prevProps).length &&
    keys.every((key) => Object.is(prevProps[key], nextProps[key]))
  );
}

// the overview builds the dialog's callbacks inline, so each of its renders
// (every tick of fleet data) handed an open sheet new ones and rebuilt its whole
// body. the dialog keeps one wrapper per callback that calls the latest one, so
// an open sheet renders again only when a value it shows changes.
export function NewSessionDialog(props: ComponentProps<typeof NewSessionDialogView>) {
  const latest = useLatestRef(props);
  const callbackKeys = Object.entries(props).flatMap(([key, value]) => (typeof value === "function" ? [key] : [])).join(",");
  const callbacks = useMemo(
    () =>
      Object.fromEntries(
        callbackKeys
          .split(",")
          .filter(Boolean)
          .map((key) => [key, (...args: unknown[]) => Reflect.apply(Reflect.get(latest.current, key), undefined, args)]),
      ),
    [callbackKeys, latest],
  );
  return <NewSessionDialogView {...props} {...callbacks} />;
}
