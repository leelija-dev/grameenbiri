-- English is the default language (client decision).
--
-- `routing.defaultLocale` flips to "en" in the same change, which makes English
-- the UNPREFIXED url space (/dashboard, /login) and moves Bengali to /bn/...
-- The runtime default (AppSetting.defaultLocale) is what a bare url resolves
-- to, so it has to flip too - otherwise every bare url would redirect to /bn/.
--
-- Prisma only alters the COLUMN default; the existing singleton row keeps its
-- 'bn' value, so the UPDATE below is required for the setting to take effect.

ALTER TABLE `AppSetting` ALTER COLUMN `defaultLocale` SET DEFAULT 'en';

UPDATE `AppSetting` SET `defaultLocale` = 'en';
