// Content ids the runtime needs without pulling in the schema library.
export const STATIONS = ['s1', 's2', 's3'] as const;
export type StationId = (typeof STATIONS)[number];
export const CHALK_IDS = ['bottle', 'neighbour', 'hands_busy', 'shaker', 'register', 'jar', 'napkin_slot'] as const;
export type ChalkId = (typeof CHALK_IDS)[number];
