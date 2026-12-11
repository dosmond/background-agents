-- Whom a child session works for, chosen by the parent agent at spawn: 'owned' children work for
-- the parent (their results are queued back into it and they list under it), 'handoff' children
-- belong to the person (they list as their own sessions and report nothing back). A person can
-- take over an owned child and the parent can release one, which makes it 'handoff'.
--
-- NULL for sessions without a parent. Existing children are not backfilled: a child with a NULL
-- kind reads as 'owned', which is what every child was before kinds, and leaving the rows alone
-- costs no writes.
ALTER TABLE sessions ADD COLUMN child_kind TEXT CHECK (child_kind IN ('owned', 'handoff'));
