from services.visibility_service import VisibilityService


def test_visibility_metrics_fixed_formulas():
    # 4 successfully analyzed responses (N = 4)
    # Target: Bata
    # Competitors: Nike, Puma
    responses_data = [
        # Resp 1: Mentions Bata (pos 1), Nike (pos 2). Bata recommended. Bata cited.
        {
            "response_id": "R1",
            "mentioned_brands": ["Bata", "Nike"],
            "recommended_brands": ["Bata"],
            "positions": {"Bata": 1, "Nike": 2},
            "brand_citations": {"Bata": True, "Nike": False}
        },
        # Resp 2: Mentions Nike (pos 1), Puma (pos 2). Nike recommended.
        {
            "response_id": "R2",
            "mentioned_brands": ["Nike", "Puma"],
            "recommended_brands": ["Nike"],
            "positions": {"Nike": 1, "Puma": 2},
            "brand_citations": {"Bata": False, "Nike": True}
        },
        # Resp 3: Mentions Bata (pos 2), Nike (pos 1). Neither explicitly recommended.
        {
            "response_id": "R3",
            "mentioned_brands": ["Bata", "Nike"],
            "recommended_brands": [],
            "positions": {"Bata": 2, "Nike": 1},
            "brand_citations": {"Bata": False, "Nike": False}
        },
        # Resp 4: Mentions Puma only (pos 1).
        {
            "response_id": "R4",
            "mentioned_brands": ["Puma"],
            "recommended_brands": ["Puma"],
            "positions": {"Puma": 1},
            "brand_citations": {"Bata": False, "Puma": True}
        }
    ]

    metrics = VisibilityService.calculate_metrics(
        target_brand="Bata",
        competitor_brands=["Nike", "Puma"],
        successful_responses_data=responses_data
    )

    bata = metrics["Bata"]
    nike = metrics["Nike"]
    puma = metrics["Puma"]

    # N = 4
    # Bata mentioned in R1 and R3 -> 2 / 4 = 50.0%
    assert bata.mention_rate == 50.0
    # Bata recommended in R1 only -> 1 / 4 = 25.0%
    assert bata.recommendation_rate == 25.0
    # Bata positions: R1=1, R3=2 -> sum=3, count=2 -> 3 / 2 = 1.5
    assert bata.average_mention_position == 1.5
    # Bata cited in R1 only -> 1 / 4 = 25.0%
    assert bata.citation_rate == 25.0

    # Presence counts:
    # Bata: R1, R3 = 2
    # Nike: R1, R2, R3 = 3
    # Puma: R2, R4 = 2
    # Total presence count = 2 + 3 + 2 = 7
    # Bata SOV = (2 / 7) * 100 = 28.57%
    assert bata.share_of_voice == 28.57
    # Nike SOV = (3 / 7) * 100 = 42.86%
    assert nike.share_of_voice == 42.86
    # Puma SOV = (2 / 7) * 100 = 28.57%
    assert puma.share_of_voice == 28.57


def test_zero_mentions_yields_null_position():
    # Target brand never mentioned in any response
    responses_data = [
        {
            "response_id": "R1",
            "mentioned_brands": ["Nike"],
            "recommended_brands": ["Nike"],
            "positions": {"Nike": 1},
            "brand_citations": {"Nike": True}
        }
    ]
    metrics = VisibilityService.calculate_metrics(
        target_brand="Bata",
        competitor_brands=["Nike"],
        successful_responses_data=responses_data
    )
    bata = metrics["Bata"]
    assert bata.mention_rate == 0.0
    # CRITICAL: Average mention position must be None (null), NOT 0!
    assert bata.average_mention_position is None
    assert bata.citation_rate == 0.0


def test_zero_denominator_handled():
    metrics = VisibilityService.calculate_metrics(
        target_brand="Bata",
        competitor_brands=["Nike"],
        successful_responses_data=[]
    )
    bata = metrics["Bata"]
    assert bata.mention_rate is None
    assert bata.recommendation_rate is None
    assert bata.average_mention_position is None
    assert bata.share_of_voice is None
    assert bata.citation_rate is None
