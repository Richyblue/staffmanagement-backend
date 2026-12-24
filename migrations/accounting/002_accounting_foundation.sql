-- Phase 2: additive accounting foundation.
-- Run manually against the existing MySQL database after taking a backup.
-- This file is intentionally NOT executed by server.js or sequelize.sync().
-- MySQL 8+ / InnoDB.

CREATE TABLE IF NOT EXISTS accounting_branches (
  id INT NOT NULL AUTO_INCREMENT,
  code VARCHAR(32) NOT NULL,
  name VARCHAR(120) NOT NULL,
  is_active TINYINT(1) NOT NULL DEFAULT 1,
  createdAt DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updatedAt DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_accounting_branches_code (code),
  UNIQUE KEY uq_accounting_branches_name (name)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

INSERT IGNORE INTO accounting_branches (code, name) VALUES
  ('LEKKI', 'Lekki'),
  ('SURULERE', 'Surulere'),
  ('VGC', 'VGC');

CREATE TABLE IF NOT EXISTS accounting_periods (
  id INT NOT NULL AUTO_INCREMENT,
  period_start DATE NOT NULL,
  period_end DATE NOT NULL,
  status ENUM('open', 'closed') NOT NULL DEFAULT 'open',
  notes TEXT NULL,
  created_by INT NULL,
  closed_by INT NULL,
  closed_at DATETIME NULL,
  createdAt DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updatedAt DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_accounting_period_dates (period_start, period_end),
  KEY idx_accounting_period_status (status),
  CONSTRAINT chk_accounting_period_dates CHECK (period_end >= period_start)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS accounting_entries (
  id BIGINT NOT NULL AUTO_INCREMENT,
  entry_date DATE NOT NULL,
  period_id INT NOT NULL,
  branch_id INT NOT NULL,
  staff_id INT NULL,
  entry_type ENUM(
    'service_work',
    'staff_commission',
    'staff_tip',
    'collection',
    'branch_expense',
    'shared_overhead',
    'staff_deduction',
    'staff_tip_payout',
    'adjustment'
  ) NOT NULL,
  amount DECIMAL(15,2) NOT NULL,
  payment_method VARCHAR(40) NULL,
  description TEXT NULL,
  status ENUM('draft', 'posted', 'void') NOT NULL DEFAULT 'draft',
  source_system VARCHAR(40) NULL,
  source_sheet VARCHAR(120) NULL,
  source_row INT NULL,
  source_key VARCHAR(190) NULL,
  recorded_by INT NULL,
  approved_by INT NULL,
  approved_at DATETIME NULL,
  voided_by INT NULL,
  voided_at DATETIME NULL,
  void_reason TEXT NULL,
  createdAt DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updatedAt DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_accounting_entry_source (source_system, source_key),
  KEY idx_accounting_entry_date_branch (entry_date, branch_id),
  KEY idx_accounting_entry_period_type (period_id, entry_type, status),
  KEY idx_accounting_entry_staff_date (staff_id, entry_date),
  KEY idx_accounting_entry_status (status),
  CONSTRAINT fk_accounting_entry_period FOREIGN KEY (period_id)
    REFERENCES accounting_periods(id) ON UPDATE CASCADE ON DELETE RESTRICT,
  CONSTRAINT fk_accounting_entry_branch FOREIGN KEY (branch_id)
    REFERENCES accounting_branches(id) ON UPDATE CASCADE ON DELETE RESTRICT,
  CONSTRAINT fk_accounting_entry_staff FOREIGN KEY (staff_id)
    REFERENCES allstaff(id) ON UPDATE CASCADE ON DELETE RESTRICT,
  CONSTRAINT chk_accounting_entry_amount CHECK (amount >= 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS accounting_audit_logs (
  id BIGINT NOT NULL AUTO_INCREMENT,
  entity_type VARCHAR(60) NOT NULL,
  entity_id BIGINT NOT NULL,
  action VARCHAR(40) NOT NULL,
  actor_user_id INT NULL,
  before_data JSON NULL,
  after_data JSON NULL,
  note TEXT NULL,
  createdAt DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY idx_accounting_audit_entity (entity_type, entity_id),
  KEY idx_accounting_audit_actor_date (actor_user_id, createdAt)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
