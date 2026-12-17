# Kuwait delivery address review

Heavy, isolated verification only. No carrier call, deployment, activation or change to HOLD.

- Kuwait checkout saves the selected area as the delivery city, keeps the governorate separate, and requires a building. Other countries retain their existing mapping.
- For existing orders, the delivery snapshot prefers a nonblank area over the stored city unless a reviewer supplied a city override. A replacement address line excludes old structured fields unless explicitly resubmitted. Free-text order notes never become delivery instructions.
- The reviewed destination is part of the existing fingerprint. Re-review unattempted manual bookings after changes. Never replay an attempted shipment. This migration does not rewrite existing orders, shipments or receipts.
- Only the authenticated admin preview needs the projected city and address. Pricing-only findings still require the existing acknowledgement. Automatic payment snapshots exclude the projection. The preview validates local data and does not establish that Shipa recognizes the area.

## Release boundary

Keep dispatch disabled. After owner approval and a verified database backup, coordinate the new parser, migration 20261217000200 and UI. The old parser rejects extra fields. The new UI blocks booking without a destination. Verify inventory curemed-schema-20261217b.json, the service-role preview and packing display before enabling any shipment path. Do not roll the parser back alone while the new SQL projection is present.

### Packing preview maintenance window

The release requires a preview outage. Before migration, arrange a maintenance window with packing staff, close open packing clients and suspend access to packing preview and booking at the gateway. Verify the temporary restriction before proceeding. If isolation is unavailable, postpone migration. Disabled dispatch alone does not block previews.

1. Keep automated dispatch paused. Apply and record the migration before the schema-gated Edge release, then publish the matching UI.
2. Restrict access to the release operator for verification. Reload the updated client, verify both normal and pricing-only previews, and check that incompatible text returns a correction request. Verify unattempted invalid work moves to review in an isolated fixture.
3. Restore packing access only after verification and require staff to reload old tabs. Keep dispatch disabled. On failure keep the maintenance window in effect until the SQL, Edge and UI contracts are compatible again.

## Local acceptance

Run the Shipa integrity and submission SQL fixtures against a disposable migrated database. Verify Hawally / Salmiya with additional floor details, a corrected address, an oversized address, omitted notes and a building change after manual review. Run checkout and packing tests and the Shipa Deno suites. No provider credentials are required.
