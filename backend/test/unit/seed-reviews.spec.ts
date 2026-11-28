import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import * as bcrypt from 'bcrypt';
import {
  REVIEWER_PASSWORD_HASH,
  SeedReviewsFile,
  SeedVenue,
  validateReviews,
} from '../../src/db/seed/seed';

// The seed's database connection is not needed to check its data.
jest.mock('../../src/db/data-source', () => ({ __esModule: true, default: {} }));

const seedDir = join(__dirname, '../../seed');
const read = <T>(name: string) => JSON.parse(readFileSync(join(seedDir, name), 'utf8')) as T;

describe('Demo reviews in the seed data (M1)', () => {
  it('TC-M1-96 every place has 3 to 8 reviews from made-up reviewers, all valid, one per reviewer per place', () => {
    const venues = read<SeedVenue[]>('venues.json');
    const file = read<SeedReviewsFile>('reviews.json');
    const ids = new Set(venues.map((v) => v.id));

    expect(validateReviews(file, ids)).toEqual([]);
    for (const v of venues) {
      const n = file.reviews.filter((r) => r.venueId === v.id).length;
      expect(n).toBeGreaterThanOrEqual(3);
      expect(n).toBeLessThanOrEqual(8);
    }
    expect(file.users.every((u) => u.email.endsWith('@studyspot.test'))).toBe(true);
  });

  it('TC-M1-96 problems are reported: unknown place or reviewer, rating outside 1..5, long text, duplicates', () => {
    const file: SeedReviewsFile = {
      users: [
        { id: '00000000-0000-4000-8000-000000000b01', email: 'r@studyspot.test', displayName: 'R' },
      ],
      reviews: [
        {
          venueId: 'v1',
          userId: '00000000-0000-4000-8000-000000000b01',
          rating: 0,
          text: 'x',
          daysAgo: 1,
        },
        {
          venueId: 'v1',
          userId: '00000000-0000-4000-8000-000000000b01',
          rating: 5,
          text: 'a'.repeat(1001),
          daysAgo: 1,
        },
        { venueId: 'v2', userId: 'nobody', rating: 4, text: null, daysAgo: -1 },
      ],
    };
    expect(validateReviews(file, new Set(['v1']))).toEqual([
      'reviews[0]: rating must be a whole number from 1 to 5',
      'reviews[1]: text must be 1 to 1000 characters, or null',
      'reviews[1]: one review per reviewer per place',
      'reviews[2]: venueId is not in the venue file',
      'reviews[2]: userId is not one of the reviewers',
      'reviews[2]: daysAgo must be a whole number of 0 or more',
    ]);
  });

  it('TC-M1-96 nobody can sign in as a demo reviewer (their password is unknown)', async () => {
    for (const guess of ['', 'devpass123', 'password', 'reviewer01']) {
      expect(await bcrypt.compare(guess, REVIEWER_PASSWORD_HASH)).toBe(false);
    }
  });
});
