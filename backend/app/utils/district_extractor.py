"""Tamil Nadu district entity extraction with canonical normalization and alias support.

Covers all 38 official districts of Tamil Nadu.
Ensures unambiguous, exact word-boundary matching and eliminates accidental substring conflicts.
Guarantees consistent mapping between user input variations, canonical representation,
and Microsoft Fabric Lakehouse Gold table identifiers.
"""

import re
from typing import Dict, List, Optional, Set, Tuple

# All 38 canonical Tamil Nadu districts (business & public domain representation)
ALL_TN_DISTRICTS: List[str] = [
    "Ariyalur",
    "Chengalpattu",
    "Chennai",
    "Coimbatore",
    "Cuddalore",
    "Dharmapuri",
    "Dindigul",
    "Erode",
    "Kallakurichi",
    "Kanchipuram",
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
]

# Canonical district to Microsoft Fabric Lakehouse district name (dbo.dim_district)
CANONICAL_TO_FABRIC_MAP: Dict[str, str] = {
    "Kanchipuram": "Kancheepuram",
    "Kanniyakumari": "Kanniyakumari",
    **{d: d for d in ALL_TN_DISTRICTS if d not in ("Kanchipuram", "Kanniyakumari")},
}

# Microsoft Fabric Lakehouse district name to canonical district name
FABRIC_TO_CANONICAL_MAP: Dict[str, str] = {
    "Kancheepuram": "Kanchipuram",
    "Kanniyakumari": "Kanniyakumari",
    **{d: d for d in ALL_TN_DISTRICTS if d not in ("Kanchipuram", "Kanniyakumari")},
}

# District ID map (1 to 38 matching dbo.dim_district in Microsoft Fabric)
DISTRICT_ID_MAP: Dict[str, int] = {
    "Ariyalur": 1,
    "Chengalpattu": 2,
    "Chennai": 3,
    "Coimbatore": 4,
    "Cuddalore": 5,
    "Dharmapuri": 6,
    "Dindigul": 7,
    "Erode": 8,
    "Kallakurichi": 9,
    "Kanchipuram": 10,
    "Kancheepuram": 10,
    "Kanchepuram": 10,
    "Kanniyakumari": 11,
    "Kanyakumari": 11,
    "Karur": 12,
    "Krishnagiri": 13,
    "Madurai": 14,
    "Mayiladuthurai": 15,
    "Nagapattinam": 16,
    "Namakkal": 17,
    "Nilgiris": 18,
    "Perambalur": 19,
    "Pudukkottai": 20,
    "Ramanathapuram": 21,
    "Ranipet": 22,
    "Salem": 23,
    "Sivaganga": 24,
    "Tenkasi": 25,
    "Thanjavur": 26,
    "Theni": 27,
    "Thoothukudi": 28,
    "Tiruchirappalli": 29,
    "Tirunelveli": 30,
    "Tirupathur": 31,
    "Tiruppur": 32,
    "Tiruvallur": 33,
    "Tiruvannamalai": 34,
    "Tiruvarur": 35,
    "Vellore": 36,
    "Viluppuram": 37,
    "Virudhunagar": 38,
}

# Canonical normalization map: maps lowercased alias/variation to canonical district name
DISTRICT_ALIAS_MAP: Dict[str, str] = {
    # Direct lowercase mappings for all 38 canonical names
    **{d.lower(): d for d in ALL_TN_DISTRICTS},
    
    # Fabric specific lowercase names
    "kancheepuram": "Kanchipuram",
    
    # Kanchipuram spelling variations (all resolve to canonical Kanchipuram)
    "kanchepuram": "Kanchipuram",
    "kanchipuram": "Kanchipuram",
    "kanchipooram": "Kanchipuram",
    "kanchi": "Kanchipuram",
    "conjeevaram": "Kanchipuram",
    "conjeeveram": "Kanchipuram",
    
    # Kanniyakumari spelling variations (all resolve to canonical Kanniyakumari)
    "kanyakumari": "Kanniyakumari",
    "kanniyakumari": "Kanniyakumari",
    "kanniakumari": "Kanniyakumari",
    "kanya kumari": "Kanniyakumari",
    "kanni kumari": "Kanniyakumari",
    "kanniya kumari": "Kanniyakumari",
    "cape comorin": "Kanniyakumari",
    "comorin": "Kanniyakumari",
    
    # Common variations and historic names
    "madras": "Chennai",
    "chengalpet": "Chengalpattu",
    "chengalpettu": "Chengalpattu",
    "kovai": "Coimbatore",
    "mayuram": "Mayiladuthurai",
    "mayavaram": "Mayiladuthurai",
    "nagai": "Nagapattinam",
    "the nilgiris": "Nilgiris",
    "ooty": "Nilgiris",
    "udhagamandalam": "Nilgiris",
    "ramnad": "Ramanathapuram",
    "sivagangai": "Sivaganga",
    "tanjore": "Thanjavur",
    "tuticorin": "Thoothukudi",
    "thoothukudi port": "Thoothukudi",
    "trichy": "Tiruchirappalli",
    "tiruchi": "Tiruchirappalli",
    "nellai": "Tirunelveli",
    "tirunelvely": "Tirunelveli",
    "tirupattur": "Tirupathur",
    "tiruppattur": "Tirupathur",
    "tirupur": "Tiruppur",
    "thiruvallur": "Tiruvallur",
    "thiruvannamalai": "Tiruvannamalai",
    "thiruvarur": "Tiruvarur",
    "villupuram": "Viluppuram",
    "virudhunagar town": "Virudhunagar",
}


def canonical_district_name(name: Optional[str]) -> Optional[str]:
    """Map any district variation, alias, or case to official canonical district name."""
    if not name:
        return None
    cleaned = str(name).strip()
    if not cleaned or cleaned.lower() in ("all", "none", "null", "undefined"):
        return None
    lower = cleaned.lower()
    if lower in DISTRICT_ALIAS_MAP:
        return DISTRICT_ALIAS_MAP[lower]
    # Check case-insensitive against ALL_TN_DISTRICTS
    for d in ALL_TN_DISTRICTS:
        if d.lower() == lower:
            return d
    return cleaned


def to_fabric_district_name(name: Optional[str]) -> Optional[str]:
    """Map canonical or alias district name to exact Microsoft Fabric Lakehouse district name."""
    canonical = canonical_district_name(name)
    if not canonical:
        return None
    return CANONICAL_TO_FABRIC_MAP.get(canonical, canonical)


def get_district_id(name: Optional[str]) -> Optional[int]:
    """Get the official 1-based district ID (1-38) from dbo.dim_district."""
    canonical = canonical_district_name(name)
    if not canonical:
        return None
    return DISTRICT_ID_MAP.get(canonical)


def is_same_district(a: Optional[str], b: Optional[str]) -> bool:
    """Check if two district representations refer to the same Tamil Nadu district."""
    if not a or not b:
        return False
    ca = canonical_district_name(a)
    cb = canonical_district_name(b)
    if not ca or not cb:
        return False
    return ca.lower() == cb.lower()


def extract_districts(text: str) -> List[str]:
    """Extract all mentioned Tamil Nadu districts in the text in order of appearance.
    
    Uses word boundaries to prevent partial word matches (e.g. 'then' matching 'Theni').
    Resolves every recognized entity to its canonical district name.
    """
    if not text:
        return []

    text_lower = text.lower()
    found: List[Tuple[int, str]] = []
    already_matched_canonical: Set[str] = set()

    # Sort aliases by length descending so multi-word aliases (e.g. 'cape comorin') match before single words
    sorted_aliases = sorted(DISTRICT_ALIAS_MAP.keys(), key=len, reverse=True)

    for alias in sorted_aliases:
        canonical = DISTRICT_ALIAS_MAP[alias]
        if canonical in already_matched_canonical:
            continue

        # Regex with word boundary check
        pattern = r"\b" + re.escape(alias) + r"\b"
        match = re.search(pattern, text_lower)
        if match:
            found.append((match.start(), canonical))
            already_matched_canonical.add(canonical)

    # Sort by position in the user sentence
    found.sort(key=lambda x: x[0])
    return [canonical for _, canonical in found]


def extract_single_district(text: str) -> Optional[str]:
    """Extract a single primary district from text, or None if none found."""
    districts = extract_districts(text)
    return districts[0] if districts else None
