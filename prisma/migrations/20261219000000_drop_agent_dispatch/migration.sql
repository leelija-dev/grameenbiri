-- The dispatch/return flow is gone: giving material to an agent now posts
-- the warehouse outflow itself (stock movements), so AgentDispatch held
-- nothing but dead rows. Client decision (2026-12-19): drop, don't keep.
--
-- Dev held 2 dispatches + 2 items (fixture data); no production history
-- exists yet. No code references the tables (grep-verified), and no other
-- table points at them, so this is two plain drops.

DROP TABLE `AgentDispatchItem`;
DROP TABLE `AgentDispatch`;
