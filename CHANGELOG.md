# Changelog

## 0.1.2 (2026-12-23)

- Keys and passwords typed into a program's arguments or into an address are now shown as dots. Before, the web page and its API showed them in clear. This covers cards, the settings form, the import list, activity, error messages and program output.
- Editing a connection keeps a hidden value as long as you leave its dots alone. Type over all the dots to replace it. If a hidden value moves to another name or another server, you are asked to enter it again.
- The form tells you when it sees a key or password in the arguments or the address, and where it fits better.
- Addresses with a login in them, such as https://name:password@example.com, now connect. Before, they always failed.
- An imported address that already has a key in it no longer asks for a browser sign-in.

## 0.1.1 (2026-12-23)

- The recovery code stays on the page until you say you have saved it. Before, it could disappear after a few seconds, both at first setup and after a password reset.
- A saved token, header or variable is only replaced when you type a new value. Before, clicking into it, or pressing Enter there, could wipe it.
- Giving a saved header or variable a new name asks for its value again. Before, it was dropped without a word.
- The phone menu closes when you tap the page you are on, and with Esc.
- Long folder paths no longer run out of cards and dialogs on phones, and rows, headings and the calls chart fit small screens.
- Search boxes show one clear button instead of two, and say when no tool matches.
- Settings dialogs point to an empty field before they send anything.
- "Show older" in Activity goes away when there is nothing older.
- A profile that was deleted, or a broken link, shows a clear message instead of an empty form or a blank page.
- Warning and error text is easier to read in light mode.

## Website 2026-12-23

- New changelog page, also available as changelog.json.
- The menu links on the "Page not found" page now lead back to the home page sections, and the page has its own title.
- Copy buttons no longer shrink and move the button beside them when they say "Copied", and stay next to the title on small phones.
- The labels in the drawing at the top have room on both sides, and the red berry is easier to read in dark mode.
- The page behind the phone menu no longer scrolls, and Esc returns to the menu button.
- The Docker steps show in full on small phones.
- Corrected how password guessing is slowed down: the waiting starts after a few wrong tries, not at the first one.

## 0.1.0 (2026-12-22)

- First version.
