# Writing

`AGENTS.md` asks for plain words and no more words than the thought needs. This
file shows what that means here, with a few passages written badly and then
well. The subjects are invented.

Using no more words than the thought needs is not the same as writing short
sentences, because a thought often includes its reason or its exception. When
writing is chopped into short statements, the facts survive but the words that
related them ("because", "so", "but", "unless") are lost, and the reader has to
work the argument out again.

The examples are about sentences, but the first thing to settle is who is
reading and what they came to do. Start from that, and from their problem when
they have one, before you describe what was built.

## Keep a reason beside what it explains

Before:

> Run the migration on a copy of the database first. The migration locks the
> orders table. Nobody can place an order during the lock. The copy shows how
> long the lock lasts.

After:

> Run the migration on a copy of the database first. The migration locks the
> orders table and nobody can place an order until it finishes, so you need the
> copy to show you how long that will be.

The first version states each fact alone and leaves the reader to find the
argument.
The second keeps the instruction short, because that thought is short, and puts
the reason in one sentence.

## Keep separate thoughts apart

Before:

> The importer reads the file once, because reading a large file twice is slow,
> so it keeps every row in memory, which means it needs more memory than the
> size of the file, so give it twice that.

After:

> The importer reads the file once and keeps every row in memory, because
> reading a large file twice is slow. That takes more memory than the size of
> the file, so give it twice the file's size.

The first version runs an explanation and an instruction into one chain, and
the reader cannot tell where the instruction starts. Join two statements only when you know how they relate: a "so" or a
"but" that you guessed tells the reader something nobody checked.

## Cut the words that tell the reader nothing

Before:

> It is important to note that, in order to be able to restore a backup, you
> will first need to make sure that the service has been stopped, due to the
> fact that the restore will otherwise fail on files that the service still
> holds open.

After:

> Stop the service before you restore a backup, or the restore will fail on the
> files the service still holds open.

Both versions carry the same facts. The second is half as long because it
drops the words around them and keeps the reason.

## Plain words before the term

Before:

> Enable branch protection on `main`.

After:

> Stop people pushing straight to `main`, so that every change has to go
> through a pull request. GitHub calls this a branch protection rule.

A reader who knows the term loses a second. A reader who does not know it can
still act, and now knows what to search for.

## Say the thing instead of selling it

Before:

> Fast. Safe. Repeatable. The release script changes how you ship.

After:

> The release script runs the same steps in the same order every time, so a
> release no longer depends on who remembers them.

The first version has a rhythm and nothing a reader could check. A fragment
or a list of three is usually a sign that the writer was arranging words for
their sound, when the reader wanted to know what the script does.

## Count only what the reader will use

Before:

> There are three things to know about the cache. First, each user has their
> own. Second, an entry expires after an hour. Third, a deploy clears every
> user's cache.

After:

> Each user has their own cache. An entry lasts an hour, and a deploy clears
> every user's cache.

Numbering helps when the reader must do steps in order or will refer back to
one of them. Here the count gives the reader nothing to use, and neither does
"two things go wrong" ahead of a sentence that names both.

## Say where it stops working

Before:

> The check catches secrets before they reach the repository.

After:

> The check catches secrets in the formats it knows, such as cloud access keys
> and private key files, before they reach the repository. It will miss a
> password someone typed into a configuration file, so a reviewer still needs
> to look.

The reader will rely on what you wrote, so tell them how far they can.

## Using these

The pairs show a direction and are not a pattern to copy. If you are unsure
about a passage, read it as the person it is for.

When you finish a page or a document, run the `humanizer` skill over what you
wrote. The skill is the file `.agents/skills/humanizer/SKILL.md`, installed
from the kit's registry (Claude Code reads it through the `.claude/skills`
link); if your tool does not load skills from that folder, read the file and
follow it. `WRITING.md` is for writing the draft, and the
skill is a check afterwards: it finds and rewrites marks of machine writing
that the pairs do not cover, such as stock words like "pivotal" and a contrast
with something nobody claimed. Where the text is vague it may add a specific
detail, which you keep only when a file in this repository backs it. If its
rewrite goes against a pair here, the pair decides.

Leave skill text and agent instructions such as `AGENTS.md` out of the check,
because a rewrite there can change what an agent does. Leave out pull request
and commit text as well: the skill is longer than most of them.
