---
name: cull-and-layout
description: Import photos, identify the best ones, and create a curated layout
triggers:
  - "cull these photos"
  - "pick the best photos"
  - "curate and layout"
  - "select best shots"
tags:
  - culling
  - curation
  - selection
version: "1.0"
---

# Cull and Layout

Import a large set of photos, identify the best ones, and create a curated photobook layout.

## Steps

1. **Import all photos**:
   ```
   photobook add <photos-folder> --recursive
   ```

2. **Analyze photos** for culling:
   - Check for duplicates (similar timestamps, same scene)
   - Identify technically weak photos (blur, bad exposure)
   - Group by scene/subject using timestamps and GPS

3. **Present culling suggestions** to the user:
   - List potential duplicates
   - Suggest which photos to keep per scene
   - Ask for confirmation before proceeding

4. **Layout the curated selection**:
   - Use `grid-2x2-spaced` for most pages
   - Use `full-bleed` for standout shots
   - Maximum 4-6 photos per page (avoid clutter)

5. **Report** what was culled and why

## Culling Criteria

- **Keep**: Sharp, well-exposed, emotionally engaging, unique perspective
- **Cull**: Duplicates, blurry, poorly exposed, redundant angles
- **Prefer**: Photos with people, action, or interesting compositions

## Notes

- Always ask before removing photos from consideration
- Mark culled photos as `hidden` rather than deleting
- User can review hidden photos later with `photobook list --all`
