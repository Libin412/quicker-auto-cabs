export interface StandPreset {
  code: string;
  name: string;
  shortLabel: string;
  lat: number;
  lng: number;
}

export const STAND_PRESETS: StandPreset[] = [
  {
    code: "1",
    name: "Kozhinjampara Bus Stand",
    shortLabel: "Kozhinjampara Stand",
    lat: 10.7402,
    lng: 76.8346,
  },
  {
    code: "2",
    name: "Athani Hospital",
    shortLabel: "Athani Hospital",
    lat: 10.7458,
    lng: 76.8148,
  },
  {
    code: "3",
    name: "Kozhinjampara Hospital",
    shortLabel: "Kozhinjampara Hospital",
    lat: 10.7382,
    lng: 76.8349,
  },
  {
    code: "4",
    name: "Nattukal Junction",
    shortLabel: "Nattukal",
    lat: 10.7383,
    lng: 76.8169,
  },
  {
    code: "5",
    name: "Athikode Junction",
    shortLabel: "Athikode",
    lat: 10.7518,
    lng: 76.8176,
  },
];

export function getStandByCode(code: string): StandPreset | null {
  const clean = code.trim().toLowerCase();
  if (clean === "default" || clean === "home" || clean === "0") {
    return STAND_PRESETS[0];
  }
  return STAND_PRESETS.find((s) => s.code === clean) || null;
}
