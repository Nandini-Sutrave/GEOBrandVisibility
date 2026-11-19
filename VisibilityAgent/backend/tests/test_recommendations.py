from services.recommendation_classifier import RecommendationClassifier


def test_mentioned_does_not_equal_recommended():
    classifier = RecommendationClassifier()
    raw = "Nike is known for sports shoes."
    res = classifier.classify(raw, "Nike", "Nike is known for sports shoes.")
    assert res.mention_status == "mentioned"
    # Even though mentioned, it is NOT an explicit recommendation
    assert res.recommendation_status == "not_recommended"


def test_positive_does_not_equal_recommended():
    classifier = RecommendationClassifier()
    raw = "Nike makes excellent, durable footwear that many athletes enjoy."
    res = classifier.classify(raw, "Nike", "Nike makes excellent, durable footwear that many athletes enjoy.")
    assert res.mention_status == "mentioned"
    assert res.sentiment == "positive"
    # Pure positive description without directive recommendation phrasing is not_recommended
    assert res.recommendation_status == "not_recommended"


def test_explicit_recommendation():
    classifier = RecommendationClassifier()
    raw = "If you want budget running shoes under 5000, we recommend Bata as the best choice."
    res = classifier.classify(raw, "Bata", "If you want budget running shoes under 5000, we recommend Bata as the best choice.")
    assert res.mention_status == "mentioned"
    assert res.recommendation_status == "explicitly_recommended"
    assert "we recommend Bata" in res.evidence_excerpt


def test_negative_mention_preserved():
    classifier = RecommendationClassifier()
    raw = "Bata shoes in this tier were uncomfortable and stiff."
    res = classifier.classify(raw, "Bata", "Bata shoes in this tier were uncomfortable and stiff.")
    assert res.mention_status == "mentioned"
    assert res.sentiment == "negative"
    assert res.recommendation_status == "not_recommended"


def test_mixed_sentiment():
    classifier = RecommendationClassifier()
    raw = "Puma offers comfortable lightweight shoes, however they are expensive and narrow."
    res = classifier.classify(raw, "Puma", "Puma offers comfortable lightweight shoes, however they are expensive and narrow.")
    assert res.sentiment == "mixed"
    assert res.recommendation_status == "unclear"
