-- Append-only ledgers (PLAN §6.3): UPDATE/DELETE rejected at the DB level.
-- Corrections are compensating rows with a reason (admin corrections surface),
-- never in-place edits. These triggers are the last line of defense behind
-- the service layer.

-- AuditLog: insert-only.
CREATE TRIGGER audit_log_no_update
BEFORE UPDATE ON AuditLog
FOR EACH ROW
SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'AuditLog is append-only: UPDATE is not permitted';

CREATE TRIGGER audit_log_no_delete
BEFORE DELETE ON AuditLog
FOR EACH ROW
SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'AuditLog is append-only: DELETE is not permitted';

-- StockMovement: insert-only. Compensating `adjustment` rows record fixes.
CREATE TRIGGER stock_movement_no_update
BEFORE UPDATE ON StockMovement
FOR EACH ROW
SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'StockMovement is append-only: UPDATE is not permitted (use an adjustment row)';

CREATE TRIGGER stock_movement_no_delete
BEFORE DELETE ON StockMovement
FOR EACH ROW
SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'StockMovement is append-only: DELETE is not permitted (use an adjustment row)';

-- WeeklyClosing: immutable week-close snapshots.
CREATE TRIGGER weekly_closing_no_update
BEFORE UPDATE ON WeeklyClosing
FOR EACH ROW
SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'WeeklyClosing snapshots are immutable: UPDATE is not permitted';

CREATE TRIGGER weekly_closing_no_delete
BEFORE DELETE ON WeeklyClosing
FOR EACH ROW
SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'WeeklyClosing snapshots are immutable: DELETE is not permitted';
