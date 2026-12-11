"""A search for one trade must not return an unrelated trade that only shares
a generic word such as "repair"."""
from app.core.text_search import (
    has_specific_tokens,
    relevance_score,
    specific_match_count,
    stem,
    tokenize_query,
)

PHONE = ("Phone repair", "I fix cracked screens, charging ports and water damage on any phone.")
PLUMBER = ("Plumbing services", "Leaking pipes, blocked drains and new taps.")
ELECTRICIAN = ("Electrical wiring", "House wiring, sockets and fault finding.")


def test_stem_joins_trade_word_forms():
    assert stem("plumber") == stem("plumbing") == "plumb"
    assert stem("cleaner") == "clean"
    assert stem("electrician").startswith("electric")
    assert stem("tap") == "tap"


def test_plumber_matches_plumbing_not_phone_repair():
    tokens = tokenize_query("plumber near me")
    assert specific_match_count(tokens, *PLUMBER) >= 1
    assert specific_match_count(tokens, *PHONE) == 0


def test_pipe_repair_expansion_ignores_generic_repair():
    tokens = tokenize_query("pipe repair")
    assert has_specific_tokens(tokens)
    assert specific_match_count(tokens, *PHONE) == 0
    assert specific_match_count(tokens, *PLUMBER) >= 1


def test_lights_out_finds_electrician():
    tokens = tokenize_query("my light is not working")
    assert specific_match_count(tokens, *ELECTRICIAN) >= 1
    assert specific_match_count(tokens, *PHONE) == 0


def test_generic_only_query_still_searches():
    tokens = tokenize_query("repair")
    assert not has_specific_tokens(tokens)
    assert relevance_score(tokens, *PHONE) == 1


def test_every_plumber_fallback_term_skips_phone_repair():
    plumber_fallbacks = ["plumber", "plumbing", "pipe repair", "leaking pipe", "drain repair"]
    for term in plumber_fallbacks:
        tokens = tokenize_query(term)
        assert has_specific_tokens(tokens), term
        assert specific_match_count(tokens, *PHONE) == 0, term


def test_bare_ac_repair_is_not_specific():
    assert not has_specific_tokens(tokenize_query("ac repair"))
