---- MODULE write_journal ----
\* write-journal.ts: one accepted operation/upload and its durable Jira ledger.
\* Process death preserves SQLite; power loss and arbitrary external Jira actions are outside this model.
EXTENDS Integers
CONSTANTS BUG_ACK_BEFORE_COMMIT, BUG_LOST_INTENT, BUG_DROP_BYTES
VARIABLES staged, durable, acked, bytes, intent, phase, mutations, done
vars == <<staged, durable, acked, bytes, intent, phase, mutations, done>>
Init == /\ staged = TRUE /\ durable = FALSE /\ acked = FALSE /\ bytes = FALSE
        /\ intent = FALSE /\ phase = "idle" /\ mutations = 0 /\ done = FALSE
Commit == /\ staged /\ ~durable
          /\ durable' = TRUE /\ bytes' = TRUE
          /\ UNCHANGED <<staged, acked, intent, phase, mutations, done>>
Ack == /\ ~acked /\ (durable \/ BUG_ACK_BEFORE_COMMIT)
       /\ acked' = TRUE
       /\ UNCHANGED <<staged, durable, bytes, intent, phase, mutations, done>>
Start == /\ durable /\ ~done /\ phase = "idle" /\ mutations < 2
         /\ IF intent /\ mutations > 0
            THEN /\ done' = TRUE /\ bytes' = FALSE /\ phase' = "idle" /\ UNCHANGED intent
            ELSE /\ intent' = ~BUG_LOST_INTENT /\ phase' = "sending"
                 /\ bytes' = (IF BUG_DROP_BYTES THEN FALSE ELSE bytes) /\ UNCHANGED done
         /\ UNCHANGED <<staged, durable, acked, mutations>>
JiraApplies == /\ phase = "sending" /\ mutations < 2
               /\ mutations' = mutations + 1 /\ phase' = "answer"
               /\ UNCHANGED <<staged, durable, acked, bytes, intent, done>>
Complete == /\ phase = "answer" /\ done' = TRUE /\ bytes' = FALSE /\ phase' = "idle"
            /\ UNCHANGED <<staged, durable, acked, intent, mutations>>
Crash == /\ staged' = FALSE /\ phase' = "idle"
         /\ UNCHANGED <<durable, acked, bytes, intent, mutations, done>>
Idle == UNCHANGED vars
Next == Commit \/ Ack \/ Start \/ JiraApplies \/ Complete \/ Crash \/ Idle
AcceptedStillDurable == acked => durable
NoDuplicateMutation == mutations <= 1
PendingUploadHasBytes == (durable /\ ~done) => bytes
====
