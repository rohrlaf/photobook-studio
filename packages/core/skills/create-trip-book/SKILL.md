---
name: create-trip-book
description: Create a photobook from a multi-day trip, with one collection per day/location and chapter intro pages
triggers:
  - "create a book from my trip"
  - "make a photobook from these photos"
  - "trip book"
  - "vacation book"
tags:
  - trip
  - travel
  - multi-day
version: "1.0"
---

# Create Trip Book

Create a photobook from a multi-day trip with photos organized by day or location.

## Steps

1. **Import photos** preserving folder structure:
   ```
   photobook add <photos-folder> --recursive
   ```
   Each subfolder becomes a collection (e.g., "day-1-tokyo", "day-2-kyoto").

2. **Add chapter intro** for each collection using the `title-intro` template:
   - Page 1 of each collection: title + description + hero image
   - Use the collection name as the chapter title

3. **Auto-layout remaining photos**:
   - Days with 1-2 photos: `full-bleed` or `grid-2-horizontal`
   - Days with 3-4 photos: `grid-2x2-spaced`
   - Days with 5-6 photos: `grid-3x2-spaced`
   - Days with 7+ photos: `grid-3x3`

4. **Apply user preferences**:
   - Use preferred fonts from preferences.json
   - Apply default spacing
   - Use accent color for chapter titles

5. **Validate** against the configured print service:
   - Check page count is within min/max
   - Ensure page count is divisible by required step

## Tips

- Landscape photos work best as `full-bleed` spreads
- Group photos by location within each day for better storytelling
- Leave some "breathing room" — don't fill every page
