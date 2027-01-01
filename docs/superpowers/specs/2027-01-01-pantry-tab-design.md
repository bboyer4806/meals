# Pantry tab: design

January 1, 2027. Nothing here is built yet. Its five tickets are in sprint Meals 2.1, listed under
[Build order](#build-order). Each says all that's needed to build it, and this says why.

## Why

Anyone in the household should be able to open Meals and see what food is at home. The household
named three uses for that: knowing when it's low or out of something, finding recipes from what it
has, and keeping a general inventory.

Items, today's page, can't do it. It lists everything the household could buy, with what's at home
mixed in, and its amounts drift, because only dinners with ingredients take food off by themselves.
Five weeks of ordinary shopping, run through the app's own code, ended with 5 gallons of milk and 30
bananas on hand.

**Goals**

- See what's on hand, by where it's kept, one tap from any screen.
- See what's low or out, and put it on the grocery list with one tap.
- Stay believable when nobody keeps it up, and be exact about what's gone when someone does.

**What would make it a failure**

- Keeping it right becomes a chore. MEA-310 set this rule for amounts on hand, and it holds here.
- It states an amount nobody can trust.
- Rows jump as people tap, so they mark the wrong thing.

**Not in this release**

- **Probably low**, from how often something is bought. It comes in a later sprint.
- **Finding recipes** from what's on hand. It comes in a later sprint, with its own design, since
  most dishes have no ingredients and recipe names rarely match grocery names: 16 of 61 did in five
  real recipes.
- Expiration dates, barcodes, the household's own places (such as a garage freezer), and one item
  kept in two places.
- **Should be on hand**, a check before shopping. See Limits.

## What people see

Pantry is a tab at `/pantry`, in the order Groceries, Pantry, Menu, Recipes. It replaces Items,
which goes away along with its links under More and at the foot of Groceries. Reports' links to an
item, and Groceries' link to questions about what's on hand, open Pantry. Everything Items did is
still here. From top to bottom:

1. **Search or add.** Typing shows every match in one list, on hand first, each with its place. When
   no item has exactly that name, **Add "oat" to Pantry** makes the item and marks that they have
   it. If an archived item has the name, Meals asks about restoring it, as Groceries does.
2. **How do these convert?** As on Items today, and only while something tracked by amount needs it.
3. **Low or out.** What someone marked Used up in the last 2 weeks and nobody has bought or marked
   Have it since, and what's below its minimum. Each has **Add**, which puts the amount last bought,
   or 1 of something never bought, on the grocery list at its usual store, or says **On the list**.
   Something a dinner finished isn't listed here. Items here are in their place below too. Hidden
   when empty.
4. **Fridge, Freezer, Cupboard, Spices, Household supplies.** Each heading counts what's on hand.
   Inside is what's on hand, by name, and then **Not on hand**, folded, with everything else kept
   there, including common groceries the household has never bought.
5. **No place yet.** The household's own items, until someone picks where each is kept. It works like
   a place, with a place picker on each row. Hidden when empty.
6. **Show archived items**, as on Items today.

Low or out starts open and the places start folded, and each device remembers what it left open. Not
on hand always starts folded.

**Rows** show the photo, the name and how Meals knows:

| Row                                           | When                                                   |
| --------------------------------------------- | ------------------------------------------------------ |
| Eggs, and under it "18 bought 5 days ago"     | Tracked by date bought                                 |
| Cumin, and under it "Checked 3 days ago"      | Someone tapped Have it since it was last bought        |
| Beef 2.5 lb, and under it "Bought 5 days ago" | Tracked by amount                                      |
| Salt, and under it "Always have"              | Marked Always have                                     |
| Milk **Out**, "1 gal bought 12 days ago"      | In Low or out. "Minimum 2 cans" when it's below that   |

Dates read today, yesterday, then "5 days ago" up to 60 days, then the date.

**One tap.** What's on hand has **Used up**, except what they always have. What isn't has **Have
it**. The row stays where it is and says Out or On hand, with **Undo**, and after Used up, Add.
Picking a place leaves the row where it is too. Rows move the next time Pantry loads. Have it on
something tracked by amount opens its sheet instead, to say how much. If something was bought after
the page loaded, Used up is refused and says so.

**Tapping an item** opens its sheet:

- The last purchase ("18 bought Sun, Dec 27 at Kroger") and **Add to list**.
- **Keep track by:** Date bought, with a Fresh food checkbox; Amount, with On hand (required) and a
  Minimum (optional), each with a unit; or Always have.
- **Kept in**, then name, notes and photo, folded, then Save and Archive.
- Conversions, for Amount only, as on Items today.

A household with nothing on hand sees one line saying that what they check off on Groceries shows up
here, and that Have it under Not on hand adds what they have now.

## How Meals knows what's on hand

Everything starts by date bought. People can switch any item.

|                           | Date bought                          | Amount              | Always have     |
| ------------------------- | ------------------------------------ | ------------------- | --------------- |
| On hand                   | From a purchase or Have it, until it's used up | Above 0   | Always          |
| Buying more               | Starts over with what was bought     | Adds to it          | Changes nothing |
| A past dinner's recipe    | Uses up what was bought              | Comes off           | Changes nothing |
| Used up                   | It's gone                            | Sets it to 0        | No button       |
| Minimum                   | None                                 | Optional            | None            |

For something tracked by date:

- What was bought is everything checked off on the latest day it was bought, less any part for a
  party.
- It's used up once recipes from that day on have used that much, in units that convert. A dish
  that's only a name uses nothing, as today.
- What a past dinner used is saved when its date passes, as today. Changing a recipe later, or
  changing or deleting a party list, changes nothing on hand.
- **Fresh food** leaves 3 weeks after it was last bought or marked Have it.
- Switching it to Amount needs a number. Switching back counts as Have it, or as Used up at 0.

Food bought for a party never counts as on hand, even after its party list is deleted. Meals keeps
every Used up and Have it with its time, not only the latest, so Probably low has them to learn
from.

**What you'll need**, on Groceries, goes by the same rules:

- Tracked by date: what's left of the last purchase counts. When Meals can't tell how much is left,
  after Have it or when units don't convert, it counts as enough. Once it's gone, there's none. An
  amount on the grocery list that doesn't convert counts as enough too, so Meals never asks how units
  convert for one of these.
- Never bought or checked: it asks "Do you have these?" with **Have it**, **No** (the same as Used
  up) and **Always have**, in place of "How much is on hand?"
- Tracked by amount: as today.

**AI assistants** see where each item is kept, how it's tracked and whether it's on hand. They can
propose where items are kept, up to 50 in one approval, which makes No place yet quick to sort. "We
finished the milk" does what Used up does. Taking part of something off, as in "we used 6 eggs",
works only for what's tracked by amount.

## Starting out

- **Amounts.** An item with a minimum keeps its amount. Every other item switches to date bought. One
  that someone counted since it was last bought starts as Have it on the day they counted it, or as
  Used up if there's none left. Any other goes by its last purchase. Amounts people typed switch too:
  an item answered None and bought since looks the same as one of those, and keeping both would leave
  the recipe ingredients Meals has asked about counting up as they do now.
- **Past purchases** count, so Pantry isn't empty on its first day. It lists some things that are
  long gone, and going through each place once sets it right.
- **Places.** The 288 common groceries start as below, and so does an item of the household's own with
  the same name. The rest start in No place yet.

| Place                   | Starts with                                                                                  |
| ----------------------- | -------------------------------------------------------------------------------------------- |
| Fridge (82)             | Fruit and vegetables, but for those in Cupboard. Dairy and eggs. Bacon, sausage, hot dogs, ham and deli meat. Ketchup, mustard, mayonnaise, dressings, BBQ, buffalo and teriyaki sauce, salsa, jam, jelly, maple syrup, pickles and relish. Orange juice, lemonade and coffee creamer. |
| Freezer (32)            | Raw meat, poultry and fish. Frozen foods. Garlic bread.                                      |
| Cupboard (109)          | Bananas, avocados, potatoes, sweet potatoes, yellow and red onions, and garlic. Everything else to eat or drink. |
| Spices (10)             | Salt, pepper, the other dried spices, and Italian and taco seasoning.                        |
| Household supplies (55) | Household and cleaning, personal care and health, baby and pet.                              |

- **Fresh food** (59) starts checked for fruit but apples; vegetables but potatoes, sweet potatoes,
  yellow and red onions, garlic, carrots and cabbage; bread and bakery but garlic bread; milk, cream,
  yogurt, sour cream and cottage cheese; and deli meat.

## Limits

**The tap matters.** Half a year of weekly taco nights, some from a recipe with beef and some only a
name, all eaten, had 14 weeks when a recipe needed beef and there was none. What you'll need said to
buy it in:

| Rule                                 | Weeks   |
| ------------------------------------ | ------- |
| Today                                | 0 of 14 |
| By date, and nobody taps Used up     | 4 of 14 |
| By date, and someone taps Used up    | 14 of 14 |

A folded **Should be on hand** list under What you'll need, with what the week's dinners count on and
Used up beside each, would catch the rest before shopping. It's left out because it's close to the
pantry checklist that was removed as too much for its value (MEA-125).

**Stocking up shows only the latest purchase.** Four cans last week and four today read as "4 cans
bought today". Anything worth counting can switch to Amount.

## Approaches

**Where the list lives**

1. Sort Items by what's on hand. The smallest change, but one long list, with dish soap between the
   chicken and the eggs.
2. **A Pantry tab that replaces Items, by place. The household picked this.** It's one tap away, and
   someone standing at the fridge can check the fridge. Each of their own items needs a place, and it
   reverses "no categories" (Q23).
3. A Pantry tab beside Items. The same food would be in two lists.

**How amounts stay true**

1. Count everything, as today. Amounts only grow when dinners are just a name or food is eaten
   outside dinner.
2. Count what goes into dinners, such as meat and cans, and date the rest. This was the first
   proposal. Some of this household's dinners are only a name, and with every other taco night like
   that, 10 weeks of eaten beef still showed 5 lb.
3. **Date everything, and count only what someone chooses to. My call.** It can be wrong by one
   purchase at most, and that corrects itself at the next one.

## Who decided what

**The household decided:** the three uses; both a one-tap way to say something's gone and dates that
need no upkeep; the Pantry tab in place of Items; Probably low from how often something is bought,
and finding recipes, each in a later sprint; and that its dinners are both recipes and names.

**My calls:** everything starting by date, with only items that have a minimum keeping their amounts;
the 2 weeks in Low or out and 3 weeks for fresh food; the starting places, with raw meat in Freezer;
folding; no redirect from `/groceries/items`; and adding from search.

**Assumptions, and what they rest on**

- Everyone in the household can see and change it. The rest of Meals works that way.
- Pantry means the fridge, freezer and spices too (MEA-310). Supplies get their own group at the end
  because Items goes away and they need a home.
- One Fridge and one Freezer are enough. Nobody has asked for more.
- Fresh food is gone in 3 weeks. In public shopping data, when people bought these again, it was
  within 3 weeks for 84% of milk, 68% of yogurt, 66% of bread and 52% of produce purchases.
- Someone taps Used up at least some of the time. The household asked for the tap.

## Build order

Each step works on its own once deployed. They share files and change the database, so they go one
after another.

1. [MEA-341]: **Give every item a place.** Kept in on today's Items sheet, the starting places, and
   assistants proposing places.
2. [MEA-342]: **Replace Items with a Pantry tab by place.** Groups, No place yet, search, the new
   links, Help and the tour. On hand goes by today's amounts.
3. [MEA-343]: **Mark things Used up or Have it.** The buttons, Undo, Low or out, Add, and adding from
   search.
4. [MEA-344]: **Track items by the date they were bought.** The new default, Keep track by, What you'll
   need, party food and existing amounts.
5. [MEA-345]: **Take fresh food off after 3 weeks.**

[MEA-341]: https://webpyro.atlassian.net/browse/MEA-341
[MEA-342]: https://webpyro.atlassian.net/browse/MEA-342
[MEA-343]: https://webpyro.atlassian.net/browse/MEA-343
[MEA-344]: https://webpyro.atlassian.net/browse/MEA-344
[MEA-345]: https://webpyro.atlassian.net/browse/MEA-345

## For the builder

**Constraints**

- The release before must keep working on the migrated database (AGENTS.md, Database), so new columns
  are optional or have a default.
- Phone first: rows fit at 320 px, tap targets are at least 44 px, and the last row's button scrolls
  clear of the feedback button.
- Messages when Meals can't be reached work as on the other lists (design.md 6.11).
- Each step updates design.md where it changes behavior: 6.8, 6.13, 6.17, 6.20, 7 and Q23.

**How it fits what's there**

- Tracking needs no new field. An item with an amount or a minimum is tracked by amount, one marked
  Always have is that, and any other is tracked by date. That last state is today's Not counted,
  which the release before already handles. It starts a count when it checks one off, so an item
  checked off during the deploy can end up tracked by amount, and can stay that way.
- Something tracked by date stores no amount. Work out what's on hand each time from received lines,
  taps and what past dinners used. Meals saves that now only for items with an amount
  (`taken_amounts`), so save it for these too. Working it out from the recipes instead would let a
  later recipe edit, or a deleted party list, change what's on hand.
- Checking off groceries no longer starts a count, but for an item with a minimum that nobody has
  counted yet, as today.
- Before a party list, or something on it, is deleted, keep how much of each received line was the
  household's own with the line, since that deletes its allocations.
- Existing amounts convert once, in a migration. Doing it at each start would undo people's later
  choices. What past dinners used stays saved, so it counts against the last purchase.
- After a tap, the page must not reload its list, or the rows would move.

**Left to you:** names of tables, columns and files, how the page is split into components, the tab's
icon, and wording not quoted here.
