# The display plan of a paper: instructions

**Task.** Plan all figures and tables of the main text except Figure 1 as one set, before any of them is drawn. Read the complete paper including the
appendix, the author's words in `figures/author.md` and in the studios, and the result files of the experiments. Look at the picked Figure 1. You plan;
artists draw. Displays that the author has picked, accepted or declared unchanged stay as they are, and the others are planned around them.

"Figure 1" means the core figure, which presents the work as a whole, whatever its number in the paper.

## What the plan settles

1. **Kind.** Each display is an experiment figure, an explanatory figure or a table. An experiment figure presents data. An explanatory figure explains a
   method, a mechanism or an example and does not need the form of a chart.
2. **One conclusion.** Each display presents one conclusion, stated in one sentence. Content that does not serve this sentence belongs to another display,
   to a table or to the appendix. Content may move between displays, and a figure may become a table or a table a figure.
3. **No repetition.** Each result is shown once among the experiment displays. The kinds of chart are considered for the whole paper together, so that the
   main text offers different kinds of figures. The kind that suits the data comes first.
4. **Suitable data.** The data are those on which the conclusion rests, taken from the result files and not only from the averages quoted in the text. They
   remain clear and legible at the printed size. Existing values may be selected, grouped, sorted, counted and binned; new experiments, analyses and
   statistics are not made. A figure needs enough data to be worth its space: a few averages, or groups that hardly differ, become a small table.
5. **A main experiment figure.** The central result of the paper has one large experiment figure across the full width of the page, which shows the data
   behind it in full.
6. **Two forms.** Each experiment figure and each table receives two suitable forms that differ from each other. The artists start from them, and the design
   is theirs. An explanatory figure receives no forms: the plan states what it explains.
7. **Space.** The space that all displays take is considered together. Some figures stand in one column, others span both. In a paper with a single
   column of text, small figures take about half of its width. Figures across the full width are preferably low. Heights are proposals and leave the
   artist room.
8. **Place.** Figure 1 stands at the top of page 2, every other display near the passage that discusses it. Attractive figures stand in the first part of the
   main text and in the last part. Consecutive pages without a display are avoided.
9. **Colour.** The figures share the colours of Figure 1, and what appears there keeps its colour. The plan names these colours in words and leaves
   everything else to the artist. All tables of the paper share one colour scheme of quiet, light grounds and one accent; the plan gives its colours.

The plan is short. It describes no layout, lists no elements that a figure must contain and does not mention rejected versions.

## Output

1. `figures/display-plan.md`, in English:
   - an overview table with one row for each display: kind, conclusion, the two forms, span, proposed height and place;
   - the colours, in a few lines;
   - a few lines for each display: conclusion, data files with the fields that matter, the two forms, and where moved content has gone.
2. **The studios.** Create or update the studio of each display as described under "A studio" in `ORGANIZER.md` of this repository: `what` is one short line,
   `records` names the data files, `kind`, `width` and `height` follow the plan. A figure receives the picked Figure 1 as `look` and its typefaces as
   `typefaces`; a table receives neither. Data files contain copied values with a short description of their fields. Existing pictures and the author's
   words remain untouched.
3. **The text.** If a display changes what the text says about it, list the affected sentences in `figures/handover.md`. The authors adapt the text
   after the figures are accepted.

## Completion

Check once that every value in the data files agrees with its source. Answer with the paths of the studios to be drawn, one per line, and nothing else.

**Revising the plan.** If the author rejects what a display shows or its kind of chart, or remains dissatisfied after a round of refinement, plan this display
anew from the author's words. If the author rejects only the execution, the plan stays as it is.
