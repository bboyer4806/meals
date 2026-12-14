# Recipe page redesign

Status: proposed, waiting for approval. Nothing is built yet.
Source: MEA-250 ("Update layout to find all options... this is a mess"). This design replaces
the layout planned in MEA-285.

Mockups, drawn with the app's own styles at the phone size MEA-250 recorded (448 × 843):

- [Whole page](../../../.superpowers/recipe-page/whole-page.png): the right-hand phone, "B. The
  whole page".
- [States](../../../.superpowers/recipe-page/b-states.png): requested and unrated, archived, no
  recipe yet, and a 320 px phone at 12 servings.
- [First screen](../../../.superpowers/recipe-page/first-screen.png): today beside the two
  directions considered.

## Why

The recipe page (`/recipes/[id]`, design 7 "Recipe") grew one ticket at a time: Tried it
(MEA-29), stars (MEA-30), who rated (MEA-32), Request (MEA-41) and others. Each control went
where its ticket put it, so the page has no overall order. Its options sit in four places, and on
a 448 × 843 phone the ingredients start below the first screen, under the tags, Tried it, the
stars, the ratings list, Request, the times, the servings and three buttons.

This is one design for the whole page: cleaner, with every function in an obvious place.

## Goals

- Every function has one home, beside what it acts on.
- The page reads top to bottom in the order it's used: what the dish is, what to do with it, the
  recipe, details about it, what the household thought of it, and managing it.
- On a 448 × 843 phone, the ingredients start on the first screen.
- One primary button, Cook. Information looks like text, and controls look like buttons.

## Non-goals

- No new functions, and none removed. Each works as design 7 describes today; only where it sits
  and how it looks changes. The one exception: the "No recipe yet" card loses its own Edit, since
  Edit is always beside the name.
- No change to the cooking view, the editor, the Recipes list, the data or the server actions.

## Anti-goals

- A function hidden behind a menu, a tab or a sheet.
- Two controls that do the same thing.
- Losing a behavior design 7 spells out: saving on tap, keeping focus after a save, the servings
  in the address, Back steps, or the print layout.

## Approaches considered

- **A. One toolbar.** Cook, Request, Rate, Print and Edit in one labeled row under the name, with
  only the recipe below it; Rate opens a sheet with Tried it, your stars and everyone's ratings.
  Every function in one place, but rating takes two taps and the toolbar is a new kind of control.
- **B. Sections (chosen).** Each function sits in the section it acts on. Nothing is behind a
  tap, and it uses only patterns the app already has. The cost: rating, Print and Archive come
  after the recipe, a scroll away on a long one.
- Dropped: tabs or a "⋯" menu, which hide functions; a bar pinned to the bottom of the screen,
  where the tab bar and the feedback button already are.

## The page, top to bottom

The page stays one column, at most 40rem wide, so phones and wider screens get the same layout.

1. **‹ Recipes.** Unchanged.
2. **Photo.** Full width, cropped to 16:9 instead of 4:3, which saves about 80 px on a 448 px
   phone. A recipe without a photo starts with its name.
3. **Name and Edit.** The name, with Edit at its right in the quiet button style, as on a party
   list. Edit is a link to the editor. It passes the servings shown when the page has a servings
   control (MEA-156), and none otherwise, as today. It is the page's only Edit. A long name wraps,
   and Edit stays beside it.
4. **Archived.** On an archived recipe only: the Archived badge and Restore under the name, as
   today.
5. **Summary line.** The household's rating as Recipes shows it, "★ 4.5 (2)", which screen
   readers hear as "Rated 4.5 by 2 people" (MEA-175), and a Tried badge when the household has
   tried it. Text, not controls. With neither, there's no line.
6. **Times.** Prep, Cook and Total, each only when set, and Total only with both, as today.
7. **Tags.** Chips that open Recipes filtered by the tag, as today.
8. **Cook and Request.** One row. Cook, the page's only primary button, fills the row, and
   Request keeps its own width beside it. Cook shows for a recipe with ingredients or steps and
   opens the cooking view at the servings shown, as today. Request shows on a recipe that isn't
   archived, saves on tap, and says Requested in its place while the dish has an active request
   (6.12). The row stays as tall as Cook, so Requested doesn't move the page. When only one of
   them shows, it sits alone at the start of the row; with neither, there's no row.
9. **Ingredients.** A card whose heading row holds "Ingredients" and, at its right, the servings
   control (− "6 servings" +). On a screen too narrow for both, the control wraps under the
   heading. "Scaled from 6 servings." goes under the heading row while the servings differ from
   the recipe's. Ingredients are grouped by section and scaled (6.6). A recipe with steps but no
   ingredients has the servings control in the Steps heading instead.
10. **Steps.** As today, numbered, with warnings when scaled (6.7).
11. **No recipe yet.** A recipe with no ingredients and no steps shows a "No recipe yet." card in
    their place, with no button of its own.
12. **Notes.** As today.
13. **Details.** One card for Source and Nutrition per serving, each under a small label. Source
    links only its web address (MEA-158). Either part is left out when empty, and the card when
    both are.
14. **Ratings.** One card: Tried it, then "Your rating" with the five stars, then "Everyone" with
    the household's average and the list of who rated (members by name, then Former member).
    Everyone is left out while nobody has rated. Saving on tap, tapping your star again to clear
    it, double taps (MEA-86), errors (MEA-111) and focus (MEA-167) work as today. The card shows
    on archived recipes too.
15. **Print and Archive.** One row after a divider. Print shows for a recipe with ingredients or
    steps. Archive shows on a recipe that isn't archived and asks first, as today. With neither,
    there's no row.

Each control that saves on tap shows its error under it, as today.

## States

| State                      | What the page shows                                                                                   |
| -------------------------- | ----------------------------------------------------------------------------------------------------- |
| Nobody has rated or tried  | No summary line. The Ratings card has Tried it and Your rating, without Everyone.                    |
| Requested                  | Requested beside Cook.                                                                                |
| Archived                   | Archived and Restore under the name. No Request, and no Archive at the end.                           |
| No recipe yet              | The "No recipe yet." card. No Cook, servings control or Print. Request alone in its row.              |
| Scaled                     | "Scaled from N servings." under the Ingredients heading, and step warnings.                           |
| No photo                   | The page starts with the name.                                                                        |
| 320 px phone               | The servings control wraps under "Ingredients", and the stars wrap under "Your rating".               |

## Print

Unchanged in content: photo, name, tags, times, "Serves N" at the servings shown, ingredients,
steps, notes, source and nutrition. "Serves N" takes the servings control's place in its heading
row. Printing leaves out ‹ Recipes, Edit, Archived and Restore, the summary line, the Cook and
Request row, the Ratings card, and the Print and Archive row.

## Help

The Recipe page's Help (`src/lib/help.ts`) follows the new layout:

- Cook opens a big-text view to cook from. Request adds this dish to Requests on the Menu, and
  then says Requested.
- Change the servings with − and + beside Ingredients, and the amounts change to match.
- A step with amounts that don't change with the servings says so.
- Edit, beside the name, changes the recipe.
- Ratings, after the recipe, has Tried it and your stars, which save as soon as you tap them.
  Tap your star again to clear it. Everyone's ratings are listed under yours.
- Print, at the end, prints the recipe at the servings shown. Archive hides it from Recipes, and
  past dinners keep it.

## What moves

| Function                         | Today                                         | New                                               |
| -------------------------------- | --------------------------------------------- | ------------------------------------------------- |
| Edit                             | Button row (its own row on a phone); No recipe card | Beside the name, only there                  |
| Tried it, your stars, who rated  | Under the tags, before the recipe             | Ratings card, after Details                       |
| Household average                | Beside your stars                             | Summary line under the name, and in Ratings       |
| Request                          | Under the ratings list                        | Beside Cook                                       |
| Servings control                 | Above the buttons                             | Ingredients heading                               |
| Print                            | Button row                                    | End row, with Archive                             |
| Source and nutrition             | A line, then a card                           | One Details card                                  |
| Photo                            | 4:3                                           | 16:9                                              |

## Documents to update when it's built

- design.md section 7, "Recipe": rewritten for the new order and where each function sits.
- `src/lib/help.ts`: the Help above.
- MEA-285: superseded. This design meets its criteria, except that Request sits beside Cook
  rather than in the ratings block.

## Left to the builder

- Spacing, sizes and how the markup is split into components.
- A quiet style for the Edit link, matching the party list's quiet Edit button.
- The ratings list's accessible name, now that its card is headed "Ratings".
- Browser tests that rely on the old order or on the No recipe card's Edit.
