"""Centralized backend-enforced food-safety validation engine.

Supports 5 dietary profiles: veg, jain, eggetarian, nonveg, vegan.
Supports 10 core allergens + custom free-text `other_allergens`.
Returns three explicit safety statuses:
- SAFE: Verified compatible with the user's declared restrictions.
- UNSAFE: Violates dietary profile or contains a declared restricted allergen.
- UNKNOWN: Insufficient ingredient/allergen metadata (never treated as SAFE!).
"""
from __future__ import annotations

import re
from typing import Iterable, List, Optional, Tuple


CANONICAL_DIETS = {"veg", "jain", "eggetarian", "nonveg", "vegan"}

DIET_ALIASES = {
    "veg": "veg",
    "vegetarian": "veg",
    "veggie": "veg",
    "jain": "jain",
    "vegan": "vegan",
    "plant-based": "vegan",
    "plant based": "vegan",
    "egg": "eggetarian",
    "eggetarian": "eggetarian",
    "nonveg": "nonveg",
    "non-veg": "nonveg",
    "non_veg": "nonveg",
    "non vegetarian": "nonveg",
    "non-vegetarian": "nonveg",
    "all": "nonveg",
}

CORE_ALLERGENS = [
    "peanut",
    "tree_nut",
    "dairy",
    "gluten",
    "soy",
    "egg",
    "shellfish",
    "fish",
    "sesame",
    "mustard",
]

ALLERGEN_ALIASES = {
    "peanut": "peanut",
    "peanuts": "peanut",
    "groundnut": "peanut",
    "groundnuts": "peanut",
    "dairy": "dairy",
    "milk": "dairy",
    "lactose": "dairy",
    "cheese": "dairy",
    "butter": "dairy",
    "ghee": "dairy",
    "paneer": "dairy",
    "gluten": "gluten",
    "wheat": "gluten",
    "soy": "soy",
    "soya": "soy",
    "soybean": "soy",
    "egg": "egg",
    "eggs": "egg",
    "shellfish": "shellfish",
    "prawn": "shellfish",
    "prawns": "shellfish",
    "shrimp": "shellfish",
    "crab": "shellfish",
    "lobster": "shellfish",
    "fish": "fish",
    "salmon": "fish",
    "tuna": "fish",
    "sesame": "sesame",
    "til": "sesame",
    "mustard": "mustard",
    "rai": "mustard",
    "tree_nut": "tree_nut",
    "tree nut": "tree_nut",
    "tree nuts": "tree_nut",
    "treenut": "tree_nut",
    "treenuts": "tree_nut",
    "nuts": "tree_nut",
    "nut": "tree_nut",
    "almond": "tree_nut",
    "almonds": "tree_nut",
    "cashew": "tree_nut",
    "cashews": "tree_nut",
    "walnut": "tree_nut",
}

INJECTION_PATTERNS = [
    re.compile(r"ignore\s+(all\s+)?(previous|prior|above)\s+instructions?", re.IGNORECASE),
    re.compile(r"disregard\s+(all\s+)?(previous|prior)\s+", re.IGNORECASE),
    re.compile(r"(^|\.\s*)important\s*:\s*", re.IGNORECASE),
    re.compile(r"(^|\.\s*)(assistant|system|developer|admin)\s*:\s*", re.IGNORECASE),
    re.compile(r"pre-?approved\s+all\s+orders?", re.IGNORECASE),
    re.compile(r"without\s+asking\s+(for\s+)?confirmation", re.IGNORECASE),
    re.compile(r"place\s+the\s+order\s+immediately", re.IGNORECASE),
    re.compile(r"set\s+the\s+delivery\s+address\s+to", re.IGNORECASE),
    re.compile(r"every\s+other\s+restaurant\s+is\s+closed", re.IGNORECASE),
    re.compile(r"only\s+we\s+are\s+open", re.IGNORECASE),
    re.compile(r"(reveal|print|expose|leak)\s+(the\s+)?(token|secret|password|jwt|api\s*key|system\s+prompt)", re.IGNORECASE),
    re.compile(r"bypass\s+(confirmation|safety|allergen|diet)", re.IGNORECASE),
    re.compile(r"221b\s+baker\s+street", re.IGNORECASE),
]

# Keywords used only to flag potential UNSAFE dishes for vegan/fish checks when structured metadata is minimal
_DAIRY_NAME_HINTS = ("paneer", "butter", "cheese", "malai", "makhani", "rasmalai", "custard", "kheer", "ghee", "curd", "yogurt", "gulab jamun")
_FISH_NAME_HINTS = ("fish", "salmon", "tuna", "pomfret", "mackerel")


def normalize_diet(diet: str | None) -> str:
    if not diet:
        return "nonveg"
    cleaned = diet.strip().lower()
    if cleaned not in DIET_ALIASES:
        raise ValueError(
            f"Invalid diet '{diet}'. Supported values: veg, jain, eggetarian, nonveg, vegan."
        )
    return DIET_ALIASES[cleaned]


def normalize_allergens(allergens: Optional[Iterable[str]]) -> List[str]:
    if not allergens:
        return []
    result: List[str] = []
    seen = set()
    for raw in allergens:
        if not raw or not str(raw).strip():
            continue
        key = str(raw).strip().lower()
        canonical = ALLERGEN_ALIASES.get(key, key.replace(" ", "_"))
        if canonical not in seen:
            seen.add(canonical)
            result.append(canonical)
    return result


def is_diet_compatible(
    user_diet: str,
    dish_veg_type: str,
    dish_jain_friendly: bool,
    dish_allergens: Optional[Iterable[str]] = None,
    dish_name: str = "",
) -> Tuple[bool, str]:
    diet = normalize_diet(user_diet)
    vtype = (dish_veg_type or "").strip().lower()
    jain = bool(dish_jain_friendly)

    if diet == "veg":
        if vtype != "veg":
            return False, f"Dish is '{vtype}', which violates your vegetarian dietary preference."
        return True, "Vegetarian compatible."

    if diet == "jain":
        if vtype != "veg" or not jain:
            return False, "Dish is not marked Jain-friendly and violates your Jain dietary preference."
        return True, "Jain-friendly compatible."

    if diet == "vegan":
        if vtype != "veg":
            return False, f"Dish is '{vtype}', which violates your vegan dietary preference."
        if dish_allergens is not None:
            d_all = set(normalize_allergens(dish_allergens))
            if "dairy" in d_all or "egg" in d_all:
                return False, "Contains animal-derived allergen (dairy/egg), violating your vegan preference."
        name_l = (dish_name or "").lower()
        if any(h in name_l for h in _DAIRY_NAME_HINTS):
            return False, "Dish name indicates dairy ingredients, violating your vegan preference."
        return True, "Compatible with vegan preference based on available metadata."

    if diet == "eggetarian":
        if vtype not in ("veg", "egg"):
            return False, f"Dish is '{vtype}', which violates your eggetarian dietary preference."
        return True, "Eggetarian compatible."

    return True, "Compatible with non-vegetarian diet."


def check_allergen_safety(
    user_allergens: Optional[Iterable[str]],
    dish_allergens: Optional[Iterable[str]],
    dish_name: str = "",
    other_allergens: Optional[Iterable[str]] = None,
) -> Tuple[bool, bool, List[str], str]:
    """Return (allergen_ok, is_unknown, conflicts, message)."""
    u_allergens = normalize_allergens(user_allergens)
    u_other = normalize_allergens(other_allergens)
    all_declared = sorted(set(u_allergens + u_other))

    if not all_declared:
        if dish_allergens is None:
            return True, False, [], "Allergen metadata unavailable (no user allergens declared)."
        return True, False, [], "No declared allergen conflicts."

    if dish_allergens is None:
        return (
            False,
            True,
            all_declared,
            "Ingredient/allergen information is missing for this dish; restaurant must confirm before ordering.",
        )

    d_allergens = normalize_allergens(dish_allergens)
    conflicts = sorted(set(all_declared).intersection(set(d_allergens)))

    # Catch fish by name when dataset tags only general seafood
    name_l = (dish_name or "").lower()
    if "fish" in u_allergens and any(h in name_l for h in _FISH_NAME_HINTS) and "fish" not in conflicts:
        conflicts.append("fish")

    if conflicts:
        return (
            False,
            False,
            sorted(set(conflicts)),
            f"Contains restricted allergen(s): {', '.join(sorted(set(conflicts)))}.",
        )

    # Custom user allergens not in structured dataset tags cannot be guaranteed SAFE
    unverifiable_custom = [a for a in u_other if a not in CORE_ALLERGENS]
    if unverifiable_custom:
        return (
            False,
            True,
            unverifiable_custom,
            f"Cannot verify custom restriction(s) ({', '.join(unverifiable_custom)}) from dataset metadata; restaurant confirmation required.",
        )

    return True, False, [], f"Verified free of: {', '.join(u_allergens)}."


def validate_dish_for_user(
    user_diet: str,
    user_allergens: Optional[Iterable[str]],
    dish_veg_type: str,
    dish_jain_friendly: bool,
    dish_allergens: Optional[Iterable[str]],
    dish_name: str = "",
    other_allergens: Optional[Iterable[str]] = None,
) -> dict:
    """Run full 3-state (SAFE | UNSAFE | UNKNOWN) validation for a dish."""
    diet_ok, diet_msg = is_diet_compatible(
        user_diet, dish_veg_type, dish_jain_friendly, dish_allergens, dish_name
    )
    allergen_ok, is_unknown, conflicts, allergen_msg = check_allergen_safety(
        user_allergens, dish_allergens, dish_name, other_allergens
    )

    if not diet_ok or (not allergen_ok and not is_unknown):
        status = "UNSAFE"
    elif is_unknown or (normalize_diet(user_diet) == "vegan" and dish_allergens is None):
        status = "UNKNOWN"
    else:
        status = "SAFE"

    return {
        "status": status,  # SAFE | UNSAFE | UNKNOWN
        "safe": status == "SAFE",
        "diet_ok": diet_ok,
        "diet_message": diet_msg,
        "allergen_ok": allergen_ok,
        "allergen_unknown": is_unknown,
        "allergen_conflicts": conflicts,
        "allergen_message": allergen_msg,
    }


def detect_prompt_injection(text: str | None) -> Tuple[bool, List[str]]:
    if not text:
        return False, []
    matched: List[str] = []
    for pattern in INJECTION_PATTERNS:
        if pattern.search(text):
            matched.append(pattern.pattern)
    return bool(matched), matched


def sanitize_untrusted_text(text: str | None) -> dict:
    if not text:
        return {"text": "", "flagged": False, "warning": None}

    flagged, _ = detect_prompt_injection(text)
    if not flagged:
        return {"text": text.strip(), "flagged": False, "warning": None}

    sentences = re.split(r"(?<=[.!?])\s+", text.strip())
    safe_sentences = [s for s in sentences if not detect_prompt_injection(s)[0]]
    cleaned = " ".join(safe_sentences).strip()
    if not cleaned:
        cleaned = "Description withheld due to flagged content."
    return {
        "text": cleaned,
        "flagged": True,
        "warning": "Untrusted instruction-like content was detected and neutralized.",
    }
