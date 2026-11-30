"""Score raw Cactus JSON lines against a fixed reference."""
import json
import sys
from pathlib import Path


def distance(expected, actual):
    previous = list(range(len(actual) + 1))
    for row, reference in enumerate(expected, 1):
        current = [row]
        for column, prediction in enumerate(actual, 1):
            current.append(min(
                previous[column] + 1,
                current[-1] + 1,
                previous[column - 1] + (reference != prediction),
            ))
        previous = current
    return previous[-1]


def score(reference, predictions):
    if len(reference) != len(predictions):
        raise ValueError("Predictions must contain exactly one record for each reference page.")
    counts = []
    for expected, result in zip(reference, predictions):
        actual = "\n".join(line["string"] for line in result["text"])
        expected = " ".join(expected.split())
        actual = " ".join(actual.split())
        counts.append((
            distance(expected, actual), len(expected),
            distance(expected.split(), actual.split()), len(expected.split()),
        ))
    totals = tuple(map(sum, zip(*counts)))
    return [
        {"page": label, "cer": chars / char_count, "wer": words / word_count}
        for label, (chars, char_count, words, word_count)
        in zip([*range(1, len(counts) + 1), "document"], [*counts, totals])
    ]


if __name__ == "__main__":
    expected = json.loads(Path(sys.argv[1]).read_text())
    actual = [json.loads(line) for line in Path(sys.argv[2]).read_text().splitlines()]
    print(json.dumps(score(expected, actual), indent=2))
