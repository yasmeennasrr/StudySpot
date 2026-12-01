# StudySpot architecture (current with SDS v0.5)

The current backend is a NestJS modular monolith with 16 business/platform modules, PostgreSQL + PostGIS and a Flutter client. The v0.5 SDS addendum is the current source for component boundaries, support flows, data retention caveats and provider selection.

## Current source diagrams

| Source | Shows |
| --- | --- |
| [`uml/fig1-system-components.puml`](uml/fig1-system-components.puml) | Mobile app, public/staff/venue clients, API, database and external providers. E-mail uses Brevo as its only external provider. |
| [`uml/fig2-backend-modules.puml`](uml/fig2-backend-modules.puml) | Current module dependencies including Support, its IEmail dependency and staff-action audit event. |
| [`uml/er-diagram.puml`](uml/er-diagram.puml) | Database entity relationships, including current presence and support data. |

Render PlantUML sources with `plantuml -tpng -tsvg docs/architecture/uml/*.puml`. Backend dependency outputs can be refreshed with `npm --prefix backend run deps:graph`.

## Current database inventory

The code registers 22 TypeORM entities. `presence_visits` stores candidate/confirmed visit state; `support_tickets` and `support_messages` store support requests/conversations. Support ticket/message retention has not been automated; the 30-day private-link expiry only ends access through that link.

## E-mail provider selection

`IEmail` selects Brevo when both `BREVO_API_KEY` and `BREVO_FROM_EMAIL` are configured. Otherwise it selects `FakeEmailAdapter`, which does not send externally. E-mail has no provider fallback. See [`docs/deploy.md`](../deploy.md) for production configuration and the SDS v0.5 for failure/retry behavior.

## References

- [Current SRS v0.7](../specs/StudySpot_SRS_v0_7.docx)
- [Current SDS v0.5](../specs/StudySpot_SDS_v0.5.docx)
- [Support ticket design and implementation](../superpowers/specs/2026-11-29-support-tickets-design.md)
- [Deployment notes](../deploy.md)
