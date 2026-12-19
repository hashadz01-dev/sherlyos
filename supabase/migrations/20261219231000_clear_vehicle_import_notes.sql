-- Imported catalogue notes are not operator notes.
-- Clear only the original import text so a later manual note is left alone.

update public.vehicles
set notes = null
where notes in (
  'Shared fleet. Assigned to a godown only when a delivery run starts. Type not in Vehicle.docx; stored as other.',
  'Source marked optional. Created inactive so it is in the master but not offered on a delivery run until the owner activates it.'
);
