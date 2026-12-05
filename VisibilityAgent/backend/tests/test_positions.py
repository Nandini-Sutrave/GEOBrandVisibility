from services.position_extractor import PositionExtractor


def test_first_mention_position_order():
    extractor = PositionExtractor(tracked_brands=["Nike", "Bata", "Puma"])
    text = "First, Nike is popular. Bata is affordable. Puma is suitable for running."
    positions = extractor.extract_positions(text)

    # First mention order:
    # 1. Nike
    # 2. Bata
    # 3. Puma
    assert positions["Nike"].first_mention_position == 1
    assert positions["Bata"].first_mention_position == 2
    assert positions["Puma"].first_mention_position == 3


def test_mention_order_is_not_explicit_ranking():
    extractor = PositionExtractor(tracked_brands=["Nike", "Bata", "Puma"])
    # Text mentions brands sequentially in prose, but DOES NOT have an explicit ranked list!
    text = "Nike is popular. Bata is affordable. Puma is suitable for running."
    positions = extractor.extract_positions(text)

    assert positions["Nike"].first_mention_position == 1
    assert positions["Bata"].first_mention_position == 2
    # CRITICAL: explicit_rank must be None!
    assert positions["Nike"].explicit_rank is None
    assert positions["Bata"].explicit_rank is None
    assert positions["Puma"].explicit_rank is None


def test_explicit_recommendation_ranking_detected():
    extractor = PositionExtractor(tracked_brands=["Nike", "Puma", "Bata"])
    text = (
        "Here are the top ranked running shoes:\n"
        "1. Nike Air Zoom\n"
        "2. Puma Velocity Nitro\n"
        "3. Bata Power Glide\n"
    )
    positions = extractor.extract_positions(text)

    assert positions["Nike"].explicit_rank == 1
    assert positions["Puma"].explicit_rank == 2
    assert positions["Bata"].explicit_rank == 3
