UPDATE "MiningContract"
SET
  "hashrate" = CASE "planName"
    WHEN 'Starter' THEN '83.586 PH/s'
    WHEN 'Basic' THEN '91.932 PH/s'
    WHEN 'Standard' THEN '101.123 PH/s'
    WHEN 'Professional' THEN '111.246 PH/s'
    WHEN 'Advanced' THEN '122.366 PH/s'
    WHEN 'Enterprise' THEN '171.312 PH/s'
    ELSE "hashrate"
  END,
  "hashrateValue" = CASE "planName"
    WHEN 'Starter' THEN 83586.018
    WHEN 'Basic' THEN 91931.614
    WHEN 'Standard' THEN 101122.608
    WHEN 'Professional' THEN 111245.707
    WHEN 'Advanced' THEN 122365.942
    WHEN 'Enterprise' THEN 171312.319
    ELSE "hashrateValue"
  END,
  "hashrateUnit" = 'TH/s'
WHERE "planName" IN (
  'Starter',
  'Basic',
  'Standard',
  'Professional',
  'Advanced',
  'Enterprise'
);
