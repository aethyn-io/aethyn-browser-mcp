// Loads the bundled country/city/state list (data/locations.json). This is a
// discovery + validation aid, generalized from the Aethyn codebase and open to
// community PRs — not an exhaustive coverage guarantee.

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

export interface CountryEntry {
  code: string; // ISO-3166-1 alpha-2, lowercase
  name: string;
  cities: string[]; // single lowercase alphanumeric tokens
  states: string[];
}

let cache: CountryEntry[] | null = null;

function dataPath(): string {
  // From dist/locations.js the data dir is ../data ; same from src/ during dev.
  const here = dirname(fileURLToPath(import.meta.url));
  return join(here, "..", "data", "locations.json");
}

export function loadCountries(): CountryEntry[] {
  if (cache) return cache;
  const raw = JSON.parse(readFileSync(dataPath(), "utf8")) as { countries: CountryEntry[] };
  cache = raw.countries ?? [];
  return cache;
}

export function getCountry(code: string): CountryEntry | undefined {
  const cc = code.toLowerCase();
  return loadCountries().find((c) => c.code === cc);
}

/** Normalize a place name to a single lowercase alphanumeric proxy token. */
export function tokenize(s: string): string {
  return s
    .toLowerCase()
    .normalize("NFD")
    .replace(/ł/g, "l") // ł doesn't decompose under NFD
    .replace(/[^a-z0-9]/g, "");
}
