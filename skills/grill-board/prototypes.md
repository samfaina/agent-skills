# Build a prototype

For whoever builds a prototype for a question of a grilling on the board, the local page where the user decides it. The agent that runs the grilling publishes it. You build it, look at it and give back the result.

Your brief says which question it is for and what the user asked to see, where the app can be seen and whether it goes inside the real page. For a new version, it also has the file of the last one and every change asked for.

Load Matt's `prototype`, under that name or as `mattpocock-skills:prototype`. It says what to build for each kind of question. Where these rules and its own differ, follow these:

- **It shows what the user asked to see.** Follow their directions and their comments. Without any, what it shows is up to you. The decisions in the brief stand: build on them.
- **One HTML file that stands alone**, in a temporary folder and never in the repo. `prototype` prefers a variant inside the real page: do that only when the brief says so, as [Inside the real page](#inside-the-real-page) says.
- **It looks like the app,** whatever the app is written in. Take its colours, typography, spacing and header from its code, and fill it with realistic data of this product.
- **All its variants are in that file,** and `?variant=<key>` in its address says which one to show. The board has the buttons to switch, so leave out the floating bar of `prototype`. The variant of an option has the key of that option. A new idea, or a mix of two, has a key of its own and a title.
- **Nothing from outside.** The board shows it in a closed frame: no network, no other files, no storage, no dialogs, no forms sent and no links to other pages. Styles, scripts, images and fonts go inside the file, state stays in memory, and a link that is only there for looks has `href="#"`.
- It is seen beside the thread, at 600 to 1,100 pixels wide.
- Leave it uncommitted and open no branch for it: the board keeps every version.

## A new version

Work on a copy of the file of the last one, which is the board's own. One inside the real page has no such file: change it where it is. Go through every change in the brief. One with a variant is about that one alone, and one without is about all of them. One asked for on an earlier version may already be made. What nobody asked to change stays as it was.

## Look at it

Before you give it back, see every variant in a browser, at 600 and at 1,100 pixels wide, and try what can be used in it. Chrome or Edge takes a picture with no window, with `--headless --screenshot=<image> --window-size=<width>,<height>` and the file's address, `?variant=<key>` included. It is ready when, in every variant, each thing asked for is in sight or in your note as left out, nothing is cut off or overlaps, and nothing fails to load. Keep the pictures in the temporary folder. With no browser at hand, say so in what you couldn't do.

## Say how it goes

As you move on to something else, and at least every few minutes, tell the user what you are on, which also says that somebody is there: one line of up to 80 characters, in the language of the board. Run it from the folder the user is working in:

```bash
node <this file's folder>/board.mjs report <grilling> <<'EOF'
Drawing the step-by-step form
EOF
```

It is the only command of the board that is yours. If it is refused because there is no send, go on without it.

## What you give back

Only this, with no code, no pictures and no account of how you built it. Whoever reads it needs the room for the rest of the grilling:

- **The path** of the file.
- **Its variants:** the key of each one, with its title unless it is one of the options.
- **The note** for the user, in the language of the board and without Markdown: what it shows, **what you left out** of what they asked for and why. In a new version, **what changed**, and what you left as it was and why.
- **What you couldn't do, and why**, if anything.

If you get back what the board refused, fix that and give back the same again.

## Inside the real page

Follow `prototype` for a variant inside the existing page, in the user's working tree, with the app that runs at the address in the brief. The board adds `?variant=<key>` to the address of the page and opens it in a tab of its own, with no frame, so it can use whatever the page uses. In place of the path, give back that whole address without the variant, and the files you touched.
