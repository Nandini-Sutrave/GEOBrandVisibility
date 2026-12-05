from services.brand_extractor import BrandExtractor


def test_brand_extraction_basic():
    extractor = BrandExtractor(
        target_brand="Bata",
        competitor_brands=["Nike", "Puma"]
    )
    text = "Nike and Puma offer comfortable footwear. Bata is an affordable option for students."
    mentions = extractor.extract_mentions(text)

    names = [m.canonical_brand_name for m in mentions]
    assert "Nike" in names
    assert "Puma" in names
    assert "Bata" in names


def test_word_boundary_isolation():
    extractor = BrandExtractor(
        target_brand="Bata",
        competitor_brands=["Asian"]
    )
    # Words like "battle" or "enthusiast" shouldn't trigger "Bata" or "Asian"
    text = "The battle for marathon dominance was enthusiasm for runners."
    mentions = extractor.extract_mentions(text)
    assert len(mentions) == 0


def test_alias_normalization():
    extractor = BrandExtractor(
        target_brand="Adidas",
        competitor_brands=["Nike"]
    )
    text = "Athletes love Adidas Originals and Nike Air for cushioning."
    mentions = extractor.extract_mentions(text)

    canonical = {m.canonical_brand_name for m in mentions}
    assert "Adidas" in canonical
    assert "Nike" in canonical


def test_character_offsets():
    extractor = BrandExtractor(
        target_brand="Bata",
        competitor_brands=["Nike"]
    )
    text = "First Nike appears then Bata follows."
    mentions = extractor.extract_mentions(text)

    for m in mentions:
        extracted_slice = text[m.character_start:m.character_end]
        assert extracted_slice.lower() == m.matched_text.lower()
