// A change that touches several files happens whole or not at all. Inside `transaction`, each write, move and removal of
// files.ts leaves here its way back; if the change stops with an error, they run from the last to the first. When one of
// them cannot be undone, the older ones stay as they are: what is on the disk is then a state the change went through,
// with every item still recorded, and the error names each path that stayed changed.
import { t } from '../../texts.ts'

export interface Step {
  /** The paths the step changes. */
  paths: readonly string[]
  /** Puts the paths back. False, or an error: it could not. */
  undo: () => boolean
  /** Whether the path is now as it was before the step. */
  isBack: (path: string) => boolean
}

let journal: Step[] | null = null
/** The message of an error before the paths were added: an outer change may still put them back. */
const messages = new WeakMap<Error, string>()

/** Whether a change is open: outside one, a write notes nothing. */
export const recording = (): boolean => journal !== null

export function record(step: Step): void {
  journal?.push(step)
}

/** Runs `fn` apart from the open change: what it writes stays when the change is undone (the state of automatic mode). */
export function apart<T>(fn: () => T): T {
  const open = journal
  journal = null
  try {
    return fn()
  } finally {
    journal = open
  }
}

/**
 * Runs `fn`. If it throws, everything it wrote goes back and the error goes up. Inside another change, only what this
 * one did goes back. An error with `settled` (the item moved whole and only its source did not go) undoes nothing.
 */
export function transaction<T>(fn: () => T): T {
  const outer = journal
  const steps = (journal ??= [])
  const start = steps.length
  try {
    return fn()
  } catch (e) {
    if (!(e as { settled?: boolean } | null)?.settled) rollback(steps, start, e)
    throw e
  } finally {
    journal = outer
  }
}

function rollback(steps: Step[], start: number, e: unknown): void {
  // The writes of the way back are not steps.
  journal = null
  while (steps.length > start && undone(steps[steps.length - 1]!)) steps.pop()
  const left = stillChanged(steps.slice(start))
  if (!(e instanceof Error)) return
  const message = messages.get(e) ?? e.message
  messages.set(e, message)
  e.message = left.length ? `${message} ${t().err.leftChanged(left.join(', '))}` : message
}

function undone(step: Step): boolean {
  try {
    return step.undo()
  } catch {
    return false
  }
}

/** The paths that are not as they were before the first step that touched them. */
function stillChanged(steps: readonly Step[]): string[] {
  const first = new Map<string, Step>()
  for (const s of steps) for (const p of s.paths) if (!first.has(p)) first.set(p, s)
  return [...first].filter(([p, s]) => {
    try {
      return !s.isBack(p)
    } catch {
      return true
    }
  }).map(([p]) => p)
}
