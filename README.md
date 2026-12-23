# institute-check

An agent skill that helps you check a training institute before you pay. It compares Google reviews with other review and complaint sites, looks for warning signs, checks the institute's claims, and gives a conclusion with a rating out of 10.

## Install

```
npx skills add Yash2301/institute-check
```

Needs Node.js 18 or later, and an agent that can search the web. A browser tool helps it read Google reviews.

## Use

Ask your agent:

> Check and rate this institute: Example Institute, Bangalore.

To also check for copied reviews, paste the institute's reviews into `reviews.txt`, or export them to `reviews.csv` or `reviews.json`, and mention the file.

You get a conclusion, a rating with reasons and a confidence level, a comparison of the sites, the main complaints, and what to ask before paying.

## What it checks

- Google reviews, plus sites such as Justdial, Shiksha, Reddit, Quora, Glassdoor, AmbitionBox and complaint sites
- Reviews that copy each other, including templates where only a name changes
- Bursts of reviews in one month, and accounts with a single review
- Trainers named unusually often
- Reviews alleging that others are fake or were requested
- What low ratings complain about
- Placement, partner and accreditation claims

You can also run only the analysis:

```
node skills/institute-check/scripts/analyze.mjs reviews.csv
```

CSV and JSON fields, all optional: `name`, `rating`, `date`, `text`, `reviewer_reviews`, `owner_reply`. Use `YYYY-MM-DD` dates.

## Limits

- It finds warning signs. It cannot prove a review or an institute is fake.
- The rating is the agent's estimate from public evidence, not an official score. The thresholds are rules of thumb and have not been calibrated against a set of known institutes.
- It reads only the reviews shown on screen and does not bulk-collect them. Many review sites restrict automated collection.
- Text pasted from Google has no star ratings, so rating checks are skipped. Expand long reviews before copying.
- The analysis script runs on your computer and sends nothing. Your agent does see the reviews.

## Tests

```
npm test
```
