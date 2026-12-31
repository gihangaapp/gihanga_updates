/**
 * locations.ts — Module 1
 *
 * Dependent location selector data. Rwanda (the platform's home market) gets
 * a full province → district hierarchy; other countries use a free-text
 * province/state + city entry. Sector is an optional text field everywhere
 * (kept as text so no fabricated dataset ships).
 *
 * PRIVACY: the app never requests device GPS permissions. This is declared,
 * coarse administrative geography only.
 */

export interface CountryOption {
  code: string;
  name: string;
  /** When true, province/district selectors use the Rwanda dataset. */
  structured?: boolean;
}

/** Common countries, Rwanda first (the platform's primary market). */
export const COUNTRIES: CountryOption[] = [
  { code: "RW", name: "Rwanda", structured: true },
  { code: "KE", name: "Kenya" },
  { code: "UG", name: "Uganda" },
  { code: "TZ", name: "Tanzania" },
  { code: "BI", name: "Burundi" },
  { code: "CD", name: "DR Congo" },
  { code: "ET", name: "Ethiopia" },
  { code: "SS", name: "South Sudan" },
  { code: "NG", name: "Nigeria" },
  { code: "GH", name: "Ghana" },
  { code: "ZA", name: "South Africa" },
  { code: "EG", name: "Egypt" },
  { code: "MA", name: "Morocco" },
  { code: "US", name: "United States" },
  { code: "CA", name: "Canada" },
  { code: "GB", name: "United Kingdom" },
  { code: "FR", name: "France" },
  { code: "BE", name: "Belgium" },
  { code: "DE", name: "Germany" },
  { code: "NL", name: "Netherlands" },
  { code: "IT", name: "Italy" },
  { code: "ES", name: "Spain" },
  { code: "SE", name: "Sweden" },
  { code: "NO", name: "Norway" },
  { code: "AE", name: "United Arab Emirates" },
  { code: "QA", name: "Qatar" },
  { code: "SA", name: "Saudi Arabia" },
  { code: "IN", name: "India" },
  { code: "CN", name: "China" },
  { code: "JP", name: "Japan" },
  { code: "KR", name: "South Korea" },
  { code: "AU", name: "Australia" },
  { code: "BR", name: "Brazil" },
  { code: "MX", name: "Mexico" },
];

export const RWANDA_PROVINCES: Record<string, string[]> = {
  "Kigali City": ["Gasabo", "Kicukiro", "Nyarugenge"],
  Eastern: ["Bugesera", "Gatsibo", "Kayonza", "Kirehe", "Ngoma", "Nyagatare", "Rwamagana"],
  Northern: ["Burera", "Gakenke", "Gicumbi", "Musanze", "Rulindo"],
  Southern: ["Gisagara", "Huye", "Kamonyi", "Muhanga", "Nyamagabe", "Nyanza", "Nyaruguru", "Ruhango"],
  Western: ["Karongi", "Ngororero", "Nyabihu", "Nyamasheke", "Rubavu", "Rusizi", "Rutsiro"],
};

export const RWANDA_PROVINCE_NAMES = Object.keys(RWANDA_PROVINCES);

export interface UserLocationValue {
  country: string; // ISO-2 ("" = unset)
  province: string;
  district: string;
  sector: string;
  city: string;
}

export const EMPTY_LOCATION: UserLocationValue = { country: "", province: "", district: "", sector: "", city: "" };

export function isStructuredCountry(code: string): boolean {
  return COUNTRIES.find((c) => c.code === code)?.structured === true;
}

export function districtsFor(country: string, province: string): string[] {
  if (!isStructuredCountry(country)) return [];
  return RWANDA_PROVINCES[province] ?? [];
}

export function countryName(code: string): string {
  return COUNTRIES.find((c) => c.code === code)?.name ?? code;
}

/**
 * Validation shared by registration and profile settings. Returns null when
 * the location is complete and consistent, or an error message.
 */
export function validateLocation(location: UserLocationValue, required: boolean): string | null {
  const anyValue = location.country || location.province || location.district || location.sector || location.city;
  if (!location.country) {
    return required && anyValue ? "Select a country to complete your location." : required ? "Select your country." : null;
  }
  if (isStructuredCountry(location.country)) {
    if (!location.province) return "Select your province.";
    if (!RWANDA_PROVINCE_NAMES.includes(location.province)) return "Select a valid province.";
    if (!location.district) return "Select your district.";
    if (!districtsFor(location.country, location.province).includes(location.district)) return "Select a valid district.";
  } else if (!location.province.trim()) {
    return "Enter your province or state.";
  }
  return null;
}
