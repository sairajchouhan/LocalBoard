---- MODULE lazy_recovery ----
\* Formal model of React 19 lazy chunk loading, offline failure recovery, and MediaView loading:
\*   1. lazyLoadable (apps/web/src/lib/lazy-loadable.ts), ErrorBoundary (apps/web/src/components/error-boundary.tsx),
\*      and RouteError retry (apps/web/src/routes/tree.tsx):
\*      - Guards pre-a309814d (CI PR #10 E2E test 57): raw React.lazy permanently poisons a chunk after an offline failure.
\*      - Guards a309814d -> 687b54f7: resetting `current` via setTimeout(..., 0) races React 19's client retry render
\*        and causes an infinite Suspense fetch loop instead of handing off to ErrorBoundary.
\*   2. MediaView (apps/web/src/features/media/media-loader.tsx):
\*      - Guards pre-a309814d review finding: notifying useSyncExternalStore listeners before assigning `loaded`
\*        leaves MediaView permanently stuck on "Loading attachment...".

EXTENDS Integers

CONSTANTS
  BUG_PERMANENT_POISON,    \* TRUE replays pre-a309814d: raw React.lazy never resets after failure
  BUG_TIMER_RESET_LOOP,    \* TRUE replays a309814d: setTimeout(..., 0) swaps wrapper before React 19 retry render
  BUG_NOTIFY_BEFORE_ASSIGN \* TRUE replays pre-a309814d review bug: listeners fire before `loaded` is set

VARIABLES
  net,         \* "offline" | "online"
  wrapper,     \* "fresh" | "pending" | "rejected" | "resolved"
  reactPhase,  \* "unmounted" | "suspending" | "retry_render" | "fallback" | "rendered"
  resetQueued, \* TRUE when reset callback is registered in resetters
  attempts,    \* fetch attempts while offline (bounded 0..2)
  poisoned,    \* TRUE when an online retry still hits the old rejected wrapper
  mediaState   \* "unmounted" | "fetching" | "loading_offline" | "rendered" | "stuck_loading"

vars == <<net, wrapper, reactPhase, resetQueued, attempts, poisoned, mediaState>>

Init ==
  /\ net = "offline"
  /\ wrapper = "fresh"
  /\ reactPhase = "unmounted"
  /\ resetQueued = FALSE
  /\ attempts = 0
  /\ poisoned = FALSE
  /\ mediaState = "unmounted"

\* --- 1. lazyLoadable + React 19 Suspense retry + ErrorBoundary / online recovery ---

MountLazy ==
  /\ reactPhase = "unmounted"
  /\ IF wrapper = "fresh"
     THEN /\ wrapper' = "pending"
          /\ reactPhase' = "suspending"
          /\ attempts' = IF net = "offline" /\ attempts < 2 THEN attempts + 1 ELSE attempts
          /\ UNCHANGED poisoned
     ELSE IF wrapper = "rejected"
     THEN /\ reactPhase' = "fallback"
          /\ poisoned' = (net = "online")
          /\ UNCHANGED <<wrapper, attempts>>
     ELSE /\ reactPhase' = "rendered"
          /\ UNCHANGED <<wrapper, attempts, poisoned>>
  /\ UNCHANGED <<net, resetQueued, mediaState>>

FetchRejectsOffline ==
  /\ wrapper = "pending"
  /\ reactPhase = "suspending"
  /\ net = "offline"
  /\ wrapper' = "rejected"
  /\ reactPhase' = "retry_render"
  /\ resetQueued' = IF BUG_PERMANENT_POISON THEN FALSE ELSE TRUE
  /\ UNCHANGED <<net, attempts, poisoned, mediaState>>

FetchResolvesOnline ==
  /\ wrapper = "pending"
  /\ reactPhase = "suspending"
  /\ net = "online"
  /\ wrapper' = "resolved"
  /\ reactPhase' = "rendered"
  /\ resetQueued' = FALSE
  /\ UNCHANGED <<net, attempts, poisoned, mediaState>>

\* Replays a309814d: setTimeout(..., 0) swaps `current` to a fresh lazy before React 19 runs its client retry render.
TimerResetsBeforeRetry ==
  /\ BUG_TIMER_RESET_LOOP
  /\ reactPhase = "retry_render"
  /\ wrapper = "rejected"
  /\ wrapper' = "fresh"
  /\ resetQueued' = FALSE
  /\ UNCHANGED <<net, reactPhase, attempts, poisoned, mediaState>>

\* React 19 discards uncommitted hooks on retry and re-runs useState(() => current).
ReactRetryRender ==
  /\ reactPhase = "retry_render"
  /\ IF wrapper = "rejected"
     THEN \* ErrorBoundary catches the rejected wrapper; componentDidCatch calls resetFailedLazyLoadables() (687b54f7).
       /\ reactPhase' = "fallback"
       /\ IF resetQueued
          THEN /\ wrapper' = "fresh"
               /\ resetQueued' = FALSE
          ELSE UNCHANGED <<wrapper, resetQueued>>
       /\ UNCHANGED attempts
     ELSE \* wrapper was swapped to "fresh" prematurely by the timer: React starts another fetch while still offline.
       /\ wrapper' = "pending"
       /\ reactPhase' = "suspending"
       /\ attempts' = IF net = "offline" /\ attempts < 2 THEN attempts + 1 ELSE attempts
       /\ UNCHANGED resetQueued
  /\ UNCHANGED <<net, poisoned, mediaState>>

GoOnline ==
  /\ net = "offline"
  /\ net' = "online"
  /\ IF resetQueued /\ wrapper = "rejected"
     THEN \* window "online" runs resetFailedLazyLoadables()
       /\ wrapper' = "fresh"
       /\ resetQueued' = FALSE
     ELSE UNCHANGED <<wrapper, resetQueued>>
  /\ mediaState' = IF mediaState = "loading_offline" THEN "fetching" ELSE mediaState
  /\ UNCHANGED <<reactPhase, attempts, poisoned>>

RetryFromFallback ==
  /\ reactPhase = "fallback"
  /\ net = "online"
  /\ ~poisoned
  /\ IF wrapper = "fresh"
     THEN /\ wrapper' = "pending"
          /\ reactPhase' = "suspending"
          /\ UNCHANGED poisoned
     ELSE \* BUG_PERMANENT_POISON: wrapper stayed rejected across reconnect and ErrorBoundary reset.
       /\ poisoned' = TRUE
       /\ UNCHANGED <<wrapper, reactPhase>>
  /\ UNCHANGED <<net, resetQueued, attempts, mediaState>>

\* --- 2. MediaView (media-loader.tsx useSyncExternalStore + online retry) ---

MountMedia ==
  /\ mediaState = "unmounted"
  /\ mediaState' = "fetching"
  /\ UNCHANGED <<net, wrapper, reactPhase, resetQueued, attempts, poisoned>>

MediaFetchFailsOffline ==
  /\ mediaState = "fetching"
  /\ net = "offline"
  /\ mediaState' = "loading_offline"
  /\ UNCHANGED <<net, wrapper, reactPhase, resetQueued, attempts, poisoned>>

MediaFetchResolvesOnline ==
  /\ mediaState = "fetching"
  /\ net = "online"
  /\ mediaState' = IF BUG_NOTIFY_BEFORE_ASSIGN THEN "stuck_loading" ELSE "rendered"
  /\ UNCHANGED <<net, wrapper, reactPhase, resetQueued, attempts, poisoned>>

Done ==
  /\ net = "online"
  /\ reactPhase \in {"rendered", "fallback"}
  /\ (reactPhase = "fallback" => poisoned)
  /\ mediaState \in {"rendered", "stuck_loading"}
  /\ UNCHANGED vars

Next ==
  \/ MountLazy
  \/ FetchRejectsOffline
  \/ FetchResolvesOnline
  \/ TimerResetsBeforeRetry
  \/ ReactRetryRender
  \/ GoOnline
  \/ RetryFromFallback
  \/ MountMedia
  \/ MediaFetchFailsOffline
  \/ MediaFetchResolvesOnline
  \/ Done

\* --- Invariants (promises to users) ---

\* Guards 687b54f7: an offline chunk failure never triggers a second Suspense retry fetch before ErrorBoundary catches it.
NoRetryLoopWhileOffline ==
  (net = "offline") => (attempts <= 1)

\* Guards a309814d (CI PR #10 test 57): after reconnecting, retrying a previously failed lazy chunk fetches fresh instead of staying poisoned.
RecoversAfterReconnect ==
  ~poisoned

\* Guards media-loader.tsx assign-before-notify ordering: once the chunk resolves online, MediaView renders it instead of staying stuck on Loading.
MediaViewRendersOnceLoaded ==
  mediaState # "stuck_loading"

====
