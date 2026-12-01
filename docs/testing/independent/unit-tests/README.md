# Independent tests for StudySpot (unit level)

Written from SRS v0.7 / SDS v0.5 by an independent tester. They import the team's real rule files
unchanged (no npm packages needed), using Node's built-in test runner.

Run from the repo root (Node 22.18+):

    STUDYSPOT_SRC="$PWD/backend/src" node --no-warnings --experimental-transform-types \
      --import ./docs/testing/independent/unit-tests/register.mjs --test docs/testing/independent/unit-tests/*.test.ts

Expected today: 86 tests, 83 pass, 3 fail (TC-IND-C01 small/5, TC-IND-B07, TC-IND-H04).
`stubs/` replaces @nestjs/common's Logger and holds a verbatim copy of isOpenNow
(its file uses decorators, which Node's type stripping cannot load).
