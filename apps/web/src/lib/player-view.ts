import launch from "../../../../evidence/snapshots/inventory-launch.json";
import type { loadCatalog } from "./catalog";

type Addon = ReturnType<typeof loadCatalog>["assessments"][number];

export const compatibilityLabels = {
  verified: "In-game tested · worked",
  declared: "Marked for Forever · not tested in game",
  unknown: "Forever support uncertain",
  incompatible: "In-game issue · incompatible",
};

export const styleLabels = {
  native: "Keep the default bags",
  unified: "One bag window",
  organized: "Categories or lists",
};

type Profile = {
  revision: string;
  style: keyof typeof styleLabels;
  fit: string;
  tradeoff: string;
};

// Plain-language summaries of the revision-pinned scope, defaultPath and
// differentiation observations. A layout preference is not a rating or test.
const profiles: Record<string, Profile> = {
  "github:905553": {
    revision: "28df239e8eeaf634f247dfc5cd34be19aa254d5b",
    style: "unified",
    fit: "One inventory window with search and sorting, plus bank and cross-character search.",
    tradeoff:
      "The built-in combined bags may already be enough for simple search.",
  },
  "github:716469792": {
    revision: "a1116a1a583aaea382335be4a618217c2c9d0e65",
    style: "organized",
    fit: "Group items into categories and search without setting up custom groups.",
    tradeoff:
      "Also replaces vendor and guild bank screens; more than a simple bag window.",
  },
  "github:1411699833": {
    revision: "deaad5a278e455e573a33c483ee81b777812d6c0",
    style: "unified",
    fit: "Combine bags and bank storage into a unified view.",
    tradeoff: "Automatically sells junk by default when visiting a vendor.",
  },
  "github:1379284941": {
    revision: "bb6a7250ad2c32a0093f60beb8f6c4fbf4768d0c",
    style: "native",
    fit: "Keep the game’s bag layout and search, with reagent grouping and sorting.",
    tradeoff: "May need the game’s combined-bag setting enabled.",
  },
  "github:1448404926": {
    revision: "e9420c7d55f431a6420e6628de110397fd274dcf",
    style: "organized",
    fit: "One searchable list for bags and bank with columns and saved views.",
    tradeoff:
      "A default loot-space helper can destroy lower-quality items without confirmation if you act on it; not automatically.",
  },
  "github:77284675": {
    revision: "ea7474fc86b1e3552273ed5248882805c4a990dc",
    style: "unified",
    fit: "Join the bags you choose, keep others separate, and search items.",
    tradeoff:
      "Automatic junk selling is off by default; advanced layout choices are optional.",
  },
  "github:220860568": {
    revision: "8e0e06df63704b9e42afb7bf1624882c8ce37f8f",
    style: "organized",
    fit: "Organize items into virtual categories with search and compressed stacks.",
    tradeoff:
      "Replaces ordinary bags but keeps the stock bank; category setup may be more than you need.",
  },
  "github:1411053455": {
    revision: "b1e5e07c397c702205edb9e5b025b1911a99fcee",
    style: "unified",
    fit: "Search one bag grid with categories, offline bank contents and account item counts.",
    tradeoff:
      "Automatically sells junk and repairs equipment by default at vendors.",
  },
  "github:1351558104": {
    revision: "dc6c3020aa37c8815cd9bb354d405ee0dfaaebfc",
    style: "unified",
    fit: "Search one window for bags and bank, with favorites and tracked items.",
    tradeoff:
      "Keyring is hidden initially; automatic selling is off by default.",
  },
  "github:1432516620": {
    revision: "fd72880c13eaabf31565829788cbce8afd17c4c3",
    style: "organized",
    fit: "Search inventory and bank in lists or grids, with groups and other characters’ storage.",
    tradeoff:
      "Upgrade popups, sounds and mail warnings are on by default; automatic selling and repairs are off.",
  },
  "github:1457399136": {
    revision: "8be40d95fdfe8e1e96765d82be80f6221ca568b5",
    style: "organized",
    fit: "Compact searchable list with name, category and value filters.",
    tradeoff:
      "Source suggests the window may open during ordinary bag updates; specialty bags aren’t confirmed.",
  },
  "github:1453370109": {
    revision: "b6c95470b43bf2aba2ac0eb535e85577952aa9bd",
    style: "organized",
    fit: "Group items into categories and search, with equipment-history categories and a separate bank tool.",
    tradeoff:
      "The project documents a separate settings folder and a bank right-click risk of equipping an item.",
  },
};

// A replacement package or retag can leave the source SHA unchanged.
// Compare only identities, ignoring download counts and collection times.
function matchesReview(addon: Addon) {
  const reviewed = launch.addons.find((entry) => entry.id === addon.addonId);
  const revision = addon.revision.value;
  if (
    !reviewed ||
    reviewed.revision.value.kind !== revision.kind ||
    reviewed.revision.value.ref !== revision.ref ||
    reviewed.revision.value.sha !== revision.sha
  )
    return false;

  const original = reviewed.release.value;
  const current = addon.compatibility.release?.value;
  if (!original || !current) return original === current;
  return (
    original.id === current.id &&
    original.tag === current.tag &&
    original.publishedAt === current.publishedAt &&
    original.assets.length === current.assets?.length &&
    original.assets.every(({ id, name }) =>
      current.assets.some((asset) => asset.id === id && asset.name === name),
    )
  );
}

export function playerProfile(addon: Addon): Profile | null {
  const profile = profiles[addon.addonId];
  const current = ["scope", "defaultPath"].every((id) =>
    addon.dimensions.some(
      (dimension) => dimension.id === id && dimension.status === "current",
    ),
  );
  const differentiation = addon.dimensions.find(
    (dimension) => dimension.id === "differentiation",
  );
  const uncontradicted =
    differentiation?.status !== "stale" &&
    differentiation?.status !== "conflicting";
  return profile?.revision === addon.revision.value.sha &&
    matchesReview(addon) &&
    current &&
    uncontradicted
    ? profile
    : null;
}
