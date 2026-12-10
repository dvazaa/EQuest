-- ============================================================================
-- SKEMA BASIS DATA UTAMA EQUEST (MySQL 8.x / MariaDB 10.6+ - Kompatibel Laragon)
-- Database: equest_db
-- Karakter Set: utf8mb4 / utf8mb4_unicode_ci
-- Catatan Keamanan:
--   1. Menggunakan CREATE TABLE IF NOT EXISTS (aman dijalankan ulang tanpa menghapus data).
--   2. Password disimpan eksklusif dalam bentuk bcrypt hash (password_hash).
--   3. TIDAK menyimpan API key, JWT secret, maupun credential Midtrans di database.
-- ============================================================================

CREATE DATABASE IF NOT EXISTS `equest_db`
  CHARACTER SET utf8mb4
  COLLATE utf8mb4_unicode_ci;

USE `equest_db`;

-- 1. TABEL USERS: Akun, Profil Publik, & Informasi Autentikasi Pengguna
CREATE TABLE IF NOT EXISTS `users` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `name` VARCHAR(100) NOT NULL,
  `email` VARCHAR(191) NOT NULL,
  `password_hash` VARCHAR(255) DEFAULT NULL COMMENT 'Bcrypt hash (NULL khusus akun murni Google OAuth)',
  `avatar` VARCHAR(50) NOT NULL DEFAULT 'scholar_blue',
  `provider` ENUM('email', 'google') NOT NULL DEFAULT 'email',
  `google_sub` VARCHAR(128) DEFAULT NULL,
  `picture` VARCHAR(255) DEFAULT NULL,
  `is_demo` TINYINT(1) NOT NULL DEFAULT 0,
  `is_auto_indexed` TINYINT(1) NOT NULL DEFAULT 0,
  `created_label` VARCHAR(40) DEFAULT NULL,
  `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_users_email` (`email`),
  KEY `idx_users_name` (`name`),
  KEY `idx_users_google_sub` (`google_sub`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 2. TABEL USER_STATS: XP, Tiket Blind Box, Streak (Asia/Makassar), & Status Premium Otoritatif (1:1 dengan users)
CREATE TABLE IF NOT EXISTS `user_stats` (
  `user_id` BIGINT UNSIGNED NOT NULL,
  `xp` INT UNSIGNED NOT NULL DEFAULT 0,
  `xp_month` INT UNSIGNED NOT NULL DEFAULT 0,
  `tickets` INT UNSIGNED NOT NULL DEFAULT 1,
  `streak` INT UNSIGNED NOT NULL DEFAULT 1,
  `previous_streak` INT UNSIGNED NOT NULL DEFAULT 0,
  `last_login_date` DATE DEFAULT NULL,
  `streak_started_date` DATE DEFAULT NULL,
  `streak_increased_date` DATE DEFAULT NULL,
  `streak_reset_date` DATE DEFAULT NULL,
  `streak_timezone` VARCHAR(50) NOT NULL DEFAULT 'Asia/Makassar',
  `login_dates_json` LONGTEXT DEFAULT NULL,
  `soal_selesai` INT UNSIGNED NOT NULL DEFAULT 0,
  `completed_latihan` INT UNSIGNED NOT NULL DEFAULT 0,
  `files_uploaded` INT UNSIGNED NOT NULL DEFAULT 0,
  `activity_month` INT UNSIGNED NOT NULL DEFAULT 0,
  `opened_boxes` INT UNSIGNED NOT NULL DEFAULT 0,
  `active_theme` VARCHAR(50) NOT NULL DEFAULT 'blue',
  `blind_box_badge_unlocked` TINYINT(1) NOT NULL DEFAULT 0,
  `is_premium` TINYINT(1) NOT NULL DEFAULT 0,
  `premium_plan` ENUM('free', 'monthly', 'semester') NOT NULL DEFAULT 'free',
  `premium_activated_label` VARCHAR(40) DEFAULT NULL,
  `premium_activated_at` DATETIME DEFAULT NULL,
  `premium_expires_at` DATETIME DEFAULT NULL,
  `premium_payment_method` VARCHAR(120) DEFAULT NULL,
  `premium_invoice` VARCHAR(100) DEFAULT NULL,
  `premium_payer_info` VARCHAR(191) DEFAULT NULL,
  `last_premium_bonus_tickets` INT UNSIGNED NOT NULL DEFAULT 0,
  `last_premium_bonus_xp` INT UNSIGNED NOT NULL DEFAULT 0,
  `last_dev_reset_at` DATETIME DEFAULT NULL,
  `previous_invoice_before_reset` VARCHAR(100) DEFAULT NULL,
  `previous_plan_before_reset` VARCHAR(30) DEFAULT NULL,
  `extra_flags_json` LONGTEXT DEFAULT NULL,
  `updated_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`user_id`),
  KEY `idx_user_stats_leaderboard` (`xp`, `soal_selesai`, `streak`),
  CONSTRAINT `fk_user_stats_user` FOREIGN KEY (`user_id`) REFERENCES `users` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 3. TABEL USER_UNLOCKED_FIGURES: Koleksi Figure 3D Blind Box per Pengguna (1:N)
CREATE TABLE IF NOT EXISTS `user_unlocked_figures` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `user_id` BIGINT UNSIGNED NOT NULL,
  `figure_id` VARCHAR(64) NOT NULL,
  `obtained_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_user_figure` (`user_id`, `figure_id`),
  KEY `idx_user_figures_user` (`user_id`),
  CONSTRAINT `fk_user_figures_user` FOREIGN KEY (`user_id`) REFERENCES `users` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 4. TABEL USER_UNLOCKED_THEMES: Koleksi Tema Spesial per Pengguna (1:N)
CREATE TABLE IF NOT EXISTS `user_unlocked_themes` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `user_id` BIGINT UNSIGNED NOT NULL,
  `theme_id` VARCHAR(64) NOT NULL,
  `obtained_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_user_theme` (`user_id`, `theme_id`),
  KEY `idx_user_themes_user` (`user_id`),
  CONSTRAINT `fk_user_themes_user` FOREIGN KEY (`user_id`) REFERENCES `users` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 5. TABEL BLIND_BOX_REWARDS: Log Hadiah Pembukaan Mystery Blind Box (1:N)
CREATE TABLE IF NOT EXISTS `blind_box_rewards` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `user_id` BIGINT UNSIGNED NOT NULL,
  `reward_uid` VARCHAR(80) NOT NULL,
  `reward_type` VARCHAR(40) NOT NULL DEFAULT 'item',
  `reward_name` VARCHAR(160) NOT NULL,
  `reward_icon` VARCHAR(32) DEFAULT NULL,
  `reward_desc` VARCHAR(255) DEFAULT NULL,
  `xp_gained` INT UNSIGNED NOT NULL DEFAULT 0,
  `tickets_gained` INT UNSIGNED NOT NULL DEFAULT 0,
  `figure_id` VARCHAR(64) DEFAULT NULL,
  `theme_id` VARCHAR(64) DEFAULT NULL,
  `date_label` VARCHAR(40) DEFAULT NULL,
  `reward_payload_json` LONGTEXT DEFAULT NULL,
  `sort_order` INT UNSIGNED NOT NULL DEFAULT 0,
  `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_user_reward_uid` (`user_id`, `reward_uid`),
  KEY `idx_rewards_user_order` (`user_id`, `sort_order`),
  CONSTRAINT `fk_blind_box_rewards_user` FOREIGN KEY (`user_id`) REFERENCES `users` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 6. TABEL USER_TASKS: Daftar Tugas, Soal, dan Status Koreksi Latihan per Pengguna (1:N)
CREATE TABLE IF NOT EXISTS `user_tasks` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `user_id` BIGINT UNSIGNED NOT NULL,
  `client_task_id` VARCHAR(64) NOT NULL,
  `name` VARCHAR(255) NOT NULL,
  `file_name` VARCHAR(255) NOT NULL,
  `file_size` VARCHAR(40) DEFAULT NULL,
  `file_type` VARCHAR(30) DEFAULT NULL,
  `raw_question_text` MEDIUMTEXT DEFAULT NULL,
  `question_count` INT UNSIGNED NOT NULL DEFAULT 0,
  `upload_date_label` VARCHAR(50) DEFAULT NULL,
  `status` VARCHAR(50) NOT NULL DEFAULT 'Sedang Dikerjakan',
  `remaining_attempts` INT NOT NULL DEFAULT 2,
  `user_score` INT NOT NULL DEFAULT 0,
  `direct_study` TINYINT(1) NOT NULL DEFAULT 0,
  `has_submitted_answer` TINYINT(1) NOT NULL DEFAULT 1,
  `questions_json` LONGTEXT NOT NULL,
  `sort_order` INT UNSIGNED NOT NULL DEFAULT 0,
  `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_user_client_task` (`user_id`, `client_task_id`),
  KEY `idx_tasks_user_order` (`user_id`, `sort_order`),
  CONSTRAINT `fk_user_tasks_user` FOREIGN KEY (`user_id`) REFERENCES `users` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 7. TABEL USER_HISTORY_ITEMS: Timeline Riwayat Aktivitas Belajar & Pencapaian per Pengguna (1:N)
CREATE TABLE IF NOT EXISTS `user_history_items` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `user_id` BIGINT UNSIGNED NOT NULL,
  `history_uid` VARCHAR(96) NOT NULL,
  `date_label` VARCHAR(50) NOT NULL,
  `day_name` VARCHAR(30) NOT NULL,
  `item_type` VARCHAR(30) NOT NULL DEFAULT 'task',
  `title` VARCHAR(255) NOT NULL,
  `subtitle` VARCHAR(255) DEFAULT NULL,
  `badge_text` VARCHAR(60) DEFAULT NULL,
  `badge_class` VARCHAR(120) DEFAULT NULL,
  `has_action` TINYINT(1) NOT NULL DEFAULT 0,
  `related_task_id` VARCHAR(64) DEFAULT NULL,
  `group_order` INT UNSIGNED NOT NULL DEFAULT 0,
  `item_order` INT UNSIGNED NOT NULL DEFAULT 0,
  `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_user_history_uid` (`user_id`, `history_uid`),
  KEY `idx_history_user_order` (`user_id`, `group_order`, `item_order`),
  CONSTRAINT `fk_user_history_user` FOREIGN KEY (`user_id`) REFERENCES `users` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 8. TABEL PAYMENT_TRANSACTIONS: Riwayat Permanen Transaksi Midtrans Sandbox (Premium & Tiket)
CREATE TABLE IF NOT EXISTS `payment_transactions` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `order_id` VARCHAR(100) NOT NULL,
  `user_id` BIGINT UNSIGNED NOT NULL,
  `user_email` VARCHAR(191) NOT NULL,
  `user_name` VARCHAR(100) DEFAULT NULL,
  `item_id` VARCHAR(40) NOT NULL,
  `item_type` ENUM('plan', 'ticket') NOT NULL,
  `item_name` VARCHAR(120) NOT NULL,
  `gross_amount` INT UNSIGNED NOT NULL,
  `bonus_tickets` INT UNSIGNED NOT NULL DEFAULT 0,
  `bonus_xp` INT UNSIGNED NOT NULL DEFAULT 0,
  `duration_days` INT UNSIGNED NOT NULL DEFAULT 0,
  `requested_channel` VARCHAR(100) DEFAULT NULL,
  `provider` VARCHAR(40) NOT NULL DEFAULT 'midtrans_sandbox',
  `snap_token` VARCHAR(255) DEFAULT NULL,
  `redirect_url` VARCHAR(500) DEFAULT NULL,
  `transaction_status` VARCHAR(40) NOT NULL DEFAULT 'pending',
  `fraud_status` VARCHAR(40) DEFAULT NULL,
  `payment_type` VARCHAR(60) DEFAULT NULL,
  `payment_method_label` VARCHAR(120) DEFAULT NULL,
  `midtrans_transaction_id` VARCHAR(100) DEFAULT NULL,
  `status_code` VARCHAR(16) DEFAULT NULL,
  `fulfilled` TINYINT(1) NOT NULL DEFAULT 0,
  `fulfilled_at` DATETIME DEFAULT NULL,
  `fulfilled_source` VARCHAR(50) DEFAULT NULL,
  `webhook_delivery_count` INT UNSIGNED NOT NULL DEFAULT 0,
  `last_duplicate_notification_at` DATETIME DEFAULT NULL,
  `fulfillment_summary_json` LONGTEXT DEFAULT NULL,
  `status_history_json` LONGTEXT DEFAULT NULL,
  `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_payment_order_id` (`order_id`),
  KEY `idx_tx_user_created` (`user_id`, `created_at`),
  KEY `idx_tx_email_status` (`user_email`, `transaction_status`),
  CONSTRAINT `fk_payment_tx_user` FOREIGN KEY (`user_id`) REFERENCES `users` (`id`) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 9. TABEL USER_FIGURE_SHOWCASE: Etalase 3 Slot Figur Pilihan di Halaman Profil (1:N, maks. 3 slot)
CREATE TABLE IF NOT EXISTS `user_figure_showcase` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `user_id` BIGINT UNSIGNED NOT NULL,
  `slot_index` TINYINT UNSIGNED NOT NULL COMMENT 'Nomor slot etalase: 1, 2, atau 3',
  `figure_id` VARCHAR(64) NOT NULL,
  `updated_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_user_showcase_slot` (`user_id`, `slot_index`),
  UNIQUE KEY `uk_user_showcase_figure` (`user_id`, `figure_id`),
  KEY `idx_showcase_user` (`user_id`),
  CONSTRAINT `fk_user_showcase_user` FOREIGN KEY (`user_id`) REFERENCES `users` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
