# Kuwait delivery address review

Heavy, isolated verification only. No carrier call, deployment, activation or change to HOLD.

- Kuwait checkout saves the selected area as the delivery city, keeps the governorate separate, and requires a building. Other countries retain their existing mapping.
- For existing orders, the delivery snapshot prefers a nonblank area over the stored city unless a reviewer supplied a city override. A replacement address line excludes old structured fields unless explicitly resubmitted. Free-text order notes never become delivery instructions.
- The reviewed destination is part of the existing fingerprint. Re-review unattempted manual bookings after changes. Never replay an attempted shipment. This migration does not rewrite existing orders, shipments or receipts.
- Only the authenticated admin preview needs the projected city and address. Pricing-only findings still require the existing acknowledgement. Automatic payment snapshots exclude the projection. The preview validates local data and does not establish that Shipa recognizes the area.

## Release boundary

Keep dispatch disabled. After owner approval and a verified database backup, coordinate the new parser, migration 20261217000200 and UI. The old parser rejects extra fields. The new UI blocks booking without a destination. Verify inventory curemed-schema-20261217b.json, the service-role preview and packing display before enabling any shipment path. Do not roll the parser back alone while the new SQL projection is present.

## Local acceptance

Run the Shipa integrity and submission SQL fixtures against a disposable migrated database. Verify Hawally / Salmiya with additional floor details, a corrected address, an oversized address, omitted notes and a building change after manual review. Run checkout and packing tests and the Shipa Deno suites. No provider credentials are required.
