export const TAMIL_NADU_DISTRICTS = [
  "Ariyalur",
  "Chengalpattu",
  "Chennai",
  "Coimbatore",
  "Cuddalore",
  "Dharmapuri",
  "Dindigul",
  "Erode",
  "Kallakurichi",
  "Kancheepuram",
  "Kanniyakumari",
  "Karur",
  "Krishnagiri",
  "Madurai",
  "Mayiladuthurai",
  "Nagapattinam",
  "Namakkal",
  "Nilgiris",
  "Perambalur",
  "Pudukkottai",
  "Ramanathapuram",
  "Ranipet",
  "Salem",
  "Sivaganga",
  "Tenkasi",
  "Thanjavur",
  "Theni",
  "Thoothukudi",
  "Tiruchirappalli",
  "Tirunelveli",
  "Tirupathur",
  "Tiruppur",
  "Tiruvallur",
  "Tiruvannamalai",
  "Tiruvarur",
  "Vellore",
  "Viluppuram",
  "Virudhunagar",
] as const;

export type TamilNaduDistrict = (typeof TAMIL_NADU_DISTRICTS)[number];

export const DISTRICT_ALIASES: Record<string, string> = {
  kanchipuram: "Kancheepuram",
  kancheepuram: "Kancheepuram",
  conjeevaram: "Kancheepuram",
  kanyakumari: "Kanniyakumari",
  kanniyakumari: "Kanniyakumari",
  capecomorin: "Kanniyakumari",
  "cape comorin": "Kanniyakumari",
  comorin: "Kanniyakumari",
  madras: "Chennai",
  chengalpet: "Chengalpattu",
  chengalpettu: "Chengalpattu",
  kovai: "Coimbatore",
  ooty: "Nilgiris",
  trichy: "Tiruchirappalli",
  tiruchi: "Tiruchirappalli",
  nellai: "Tirunelveli",
  tuticorin: "Thoothukudi",
  tanjore: "Thanjavur",
  thiruvallur: "Tiruvallur",
  thiruvannamalai: "Tiruvannamalai",
  thiruvarur: "Tiruvarur",
  villupuram: "Viluppuram",
};

export function canonicalDistrictName(district: string | null | undefined): string {
  if (!district) return "";
  const trimmed = district.trim();
  const lower = trimmed.toLowerCase();
  return DISTRICT_ALIASES[lower] || trimmed;
}

export function isSameDistrict(
  a: string | null | undefined,
  b: string | null | undefined
): boolean {
  if (!a || !b) return false;
  if (a === b) return true;
  return canonicalDistrictName(a).toLowerCase() === canonicalDistrictName(b).toLowerCase();
}
