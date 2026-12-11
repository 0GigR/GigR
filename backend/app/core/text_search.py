"""Shared free-text search helpers (used by the services search and the Gigr agent).

Naive full-phrase ILIKE matching fails on real queries: searching
"samsung repair guy" would never match a service titled "Samsung phone
repairs" because the whole phrase isn't a substring of the title. These
helpers tokenize the query into meaningful words so any-word matching +
relevance ranking works.
"""
import re

# Common filler words that carry no search signal.
SEARCH_STOPWORDS = {
    "a", "an", "the", "for", "to", "me", "my", "i", "someone", "somebody",
    "guy", "person", "people", "who", "can", "will", "need", "needs", "want",
    "wants", "find", "get", "hire", "some", "any", "and", "or", "of", "with",
    "please", "help", "looking", "look", "service", "services", "job", "jobs",
    "near", "around", "here", "there", "that", "this", "is", "are", "do",
    "does", "you", "your", "am", "in", "on", "at", "good", "best", "great",
}


SYNONYM_EXPANSIONS = {
    "physiotherapy": ["massage", "therapy"],
    "physiotherapist": ["massage", "masseuse"],
    "masseuse": ["massage"],
    "masseur": ["massage"],
    "sore": ["massage"],
    "hurts": ["massage"],
    "insects": ["fumigation", "pest"],
    "infestation": ["fumigation", "pest"],
    "cockroach": ["fumigation"],
    "bedbug": ["fumigation"],
    "pest": ["fumigation"],
    "leaking": ["plumber", "plumbing"],
    "pipe": ["plumber", "plumbing"],
    "tap": ["plumber", "plumbing"],
    "drain": ["plumber", "plumbing"],
    "generator": ["electrician", "mechanic"],
    "wiring": ["electrician"],
    "spark": ["electrician"],
    "light": ["electrician", "electrical"],
    "lights": ["electrician", "electrical"],
    "bulb": ["electrician", "electrical"],
    "socket": ["electrician", "electrical"],
    "power": ["electrician", "electrical"],
    "nepa": ["electrician", "electrical"],
}


# Words that describe almost any trade. On their own they say nothing about
# WHICH trade, so "pipe repair" must not match "Phone repair" just because
# both contain "repair". A listing has to match at least one specific word.
GENERIC_TOKENS = {
    "repair", "repairs", "repairer", "fix", "fixes", "fixing", "fixer",
    "work", "works", "worker", "workers", "expert", "experts", "man", "men",
    "woman", "women", "technician", "technicians", "maintenance", "install",
    "installation", "installer", "specialist", "professional", "pro",
    "urgent", "urgently", "fast", "quick", "cheap", "affordable", "home",
    "house", "office", "now", "today", "tonight", "tomorrow", "not", "working",
    "broken", "spoilt", "spoiled", "problem", "issue", "issues",
}

# Suffixes trimmed so "plumber" also finds "plumbing", "cleaner" finds
# "cleaning" and "electrician" finds "electrical". The stem must keep at least
# five letters so short words are never reduced to something meaningless.
_STEM_SUFFIXES = ("ings", "ians", "ers", "ing", "ian", "er", "s")
_MIN_STEM = 5


def stem(word: str) -> str:
    """Trim one common suffix from ``word``, keeping at least five letters."""
    for suffix in _STEM_SUFFIXES:
        if word.endswith(suffix) and len(word) - len(suffix) >= _MIN_STEM:
            return word[: -len(suffix)]
    return word


def is_generic(token: str) -> bool:
    return token in GENERIC_TOKENS


def tokenize_query(query: str) -> list[str]:
    """Split a free-text query into significant lowercase tokens with synonym expansion.

    Drops stopwords and tokens shorter than 3 chars. Returns [] if nothing
    meaningful remains (caller should fall back to raw-phrase matching).
    """
    words = re.split(r"\W+", (query or "").lower())
    base_tokens = [w for w in words if len(w) >= 3 and w not in SEARCH_STOPWORDS]
    expanded_tokens = list(base_tokens)
    for word_token in base_tokens:
        if word_token in SYNONYM_EXPANSIONS:
            for syn in SYNONYM_EXPANSIONS[word_token]:
                if syn not in expanded_tokens:
                    expanded_tokens.append(syn)
    return expanded_tokens


def compact(text: str) -> str:
    """Lowercase and keep only alphanumerics.

    Word-spanning queries were failing badly: "woodworks" did not match a listing
    titled "Wood Works, Furniture", because plain substring matching cannot see
    across the space. Comparing both sides with their separators removed fixes
    that class of query, and also makes "woodwork" match "woodworks" for free.
    """
    return re.sub(r"[^a-z0-9]", "", (text or "").lower())


def relevance_score(tokens: list[str], *fields: str) -> int:
    """Count how many query tokens appear across the given text fields.

    Checks the raw text and the separator-stripped text, so scoring agrees with
    the database's matching.
    """
    hay = " ".join(f or "" for f in fields).lower()
    compact_hay = compact(hay)
    return sum(1 for token in tokens if _token_in(token, hay, compact_hay))


def _token_in(token: str, hay: str, compact_hay: str) -> bool:
    for variant in {token, stem(token)}:
        if variant in hay:
            return True
        collapsed = compact(variant)
        if collapsed and collapsed in compact_hay:
            return True
    return False


def specific_match_count(tokens: list[str], *fields: str) -> int:
    """How many of the query's specific (non-generic) tokens appear in the fields."""
    hay = " ".join(f or "" for f in fields).lower()
    compact_hay = compact(hay)
    return sum(1 for t in tokens if not is_generic(t) and _token_in(t, hay, compact_hay))


def has_specific_tokens(tokens: list[str]) -> bool:
    return any(not is_generic(t) for t in tokens)
