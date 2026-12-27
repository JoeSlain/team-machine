import { useState } from 'react'
import { nowMs } from '~/features/tm/now'
import { Dialog } from '~/ui/Dialog'
import { NativeChoice, NativeForm, NativeSection } from '~/ui/NativeChoice'
import { snoozeDays, snoozeStart, snoozeTimes } from './snoozeTimes'

export type SnoozeSheetProps = { open: boolean; onClose: () => void; onSnooze: (untilMs: number) => void }

export function SnoozeSheet({ open, onClose, onSnooze }: SnoozeSheetProps) {
  const [now, setNow] = useState(nowMs)
  const [until, setUntil] = useState(() => snoozeStart(now))
  const [wasOpen, setWasOpen] = useState(open)
  if (open !== wasOpen) {
    setWasOpen(open)
    if (open) {
      const opened = nowMs()
      setNow(opened)
      setUntil(snoozeStart(opened))
    }
  }
  const day = new Date(until).setHours(0, 0, 0, 0)
  const pickDay = (value: string) => {
    const at = new Date(until)
    const next = new Date(Number(value))
    next.setHours(at.getHours(), at.getMinutes())
    setUntil(Math.max(next.getTime(), Number(snoozeTimes(Number(value), now)[0]!.value)))
  }
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => { if (!next) onClose() }}
      title="Snooze until"
      width={360}
      nativeSheet={{}}
      primary={{ label: 'Snooze', onPress: () => { onClose(); onSnooze(until) } }}
      secondary={{ label: 'Cancel', onPress: onClose }}
    >
      <NativeForm>
        <NativeSection footer="It comes back sooner if it needs your answer or fails.">
          <NativeChoice label="Day" menu options={snoozeDays(now)} selection={String(day)} onSelect={pickDay} />
          <NativeChoice label="Time" menu options={snoozeTimes(day, now)} selection={String(until)} onSelect={(value) => setUntil(Number(value))} />
        </NativeSection>
      </NativeForm>
    </Dialog>
  )
}
