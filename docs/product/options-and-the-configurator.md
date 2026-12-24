# Product options and the configurator

Carrying several product variants on one BOM by putting conditions on lines, then resolving a chosen configuration into the list of parts it actually needs.

*In the app: `/configure`, `/parts/:id`*

---

Most products ship in more than one flavour, and maintaining a separate assembly for each one is how BOMs get out of step with each other. TurboPLM lets one BOM carry every variant: lines are tagged with the option values they belong to, and the [Configurator](https://saas.turboplm.com/configure) resolves a chosen set of answers into the list of parts that configuration actually needs.

Three pieces, in order: option groups on the part, conditions on the BOM lines, then a resolution.

## Option groups and values

The **Options** tab on a part page is where the choices live. A group is one question — Battery, Housing colour, Cable length — and its values are the answers.

1. **Press Add option group**
   On the Options tab of the part that is the configurable product.
2. **Give it a Code and a Name**
   The code is the short identifier used when resolving — up to 20 characters of letters, digits, underscore and hyphen, e.g. BATTERY. The name is what people read, e.g. Battery pack. A code already used on this part is refused.
3. **Decide Required and Multi-select**
   Required means a variant cannot be resolved without an answer to this group. Multi-select means more than one value may be chosen at once — leave it off and the group takes exactly one.
4. **Add the values**
   Add value on the group card. Each value has its own code and name (6S — 6-cell pack). Turn on Default to have it preselected on the Configurator page.

Each value shows how many BOM lines currently depend on it, so you can see what deleting one would affect. A group with no values cannot be configured, and the table says so.

## Putting conditions on BOM lines

Conditions are set from the eBOM, not from the Options tab. Open a line with **Edit** on the **eBOM** tab and an `Options` field appears at the foot of the form, grouped by option group. It only appears once the part has at least one option group.

- Leave it empty and the line is *always* included, whatever is chosen.
- Pick one or more values and the line is included only for configurations that selected at least one of them.

> [!NOTE]
> On an existing line, selecting values *replaces* that line&rsquo;s conditions rather than adding to them. Leave the field untouched and the conditions stay as they are.

The values offered are only the ones belonging to this part&rsquo;s own option groups. Conditioning a line on another part&rsquo;s option is refused with `Option values must belong to an option group of this part`. Like every other BOM edit, this needs the revision to be In Work.

### The rule that decides what is in

There is only one, and it is worth stating plainly:

- A line with no conditions is always included.
- A line with conditions is included when at least one of its condition values has been selected.

So conditions on a line are an *or*, not an *and*. A line tagged with both `4S` and `6S` is in for either battery, not only for both.

## Resolving a configuration

[Configurator](https://saas.turboplm.com/configure) is in the sidebar. Pick the product and the revision, answer the groups, and press **Resolve**.

Each group gets one control: a single-select where the group takes one answer, a multi-select where it takes several. Values marked default come preselected. Required groups are tagged `Required` in red. A part with no option groups says so — every line of that revision is unconditional.

### What comes back

- Three tiles: `Included lines`, `Excluded lines` and `Always included`, the last being how many lines carry no conditions at all.
- The included lines in a table — find number, part, category, quantity, resolved revision, and a `Conditions` column showing either the option codes that let the line in, or `always`.
- The excluded lines behind an `Excluded lines` panel you can open. They are worth a look: a line you expected in the build appearing here usually means its conditions are wrong, not that your answers were.

The card header repeats the part, the revision and the selections you made, so a screenshot of the result says what it was a result of.

> [!WARNING]
> Two things are refused rather than guessed at, both by name. Leaving a required group unanswered gives `Select an option for Battery pack`. Giving two values to a group that is not multi-select gives `Battery pack accepts a single option`. In both cases the message names the group, so you know which control to go back to.

Resolution is a read. It works on any revision, released or not, and it changes nothing — it does not create a variant part, and it does not write to the BOM. What you get is the answer to &ldquo;what does this configuration need?&rdquo;, which is the question a build or a quote actually asks.

Deleting an option value, or a whole group, removes the conditions built on it from every BOM line — the confirmation tells you how many lines that is. A line left with no conditions at all afterwards is unconditional, which means it starts appearing in every configuration. Read the count before you confirm.

## See also

- [Building the eBOM](../product/building-the-ebom.md)
- [Working with parts](../product/working-with-parts.md)
- [Comparing structures: BOM Compare and Baselines](../product/baselines-and-bom-compare.md)
