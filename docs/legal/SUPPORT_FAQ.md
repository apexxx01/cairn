# Cairn support FAQ

Grounded in the code (`cairn/src`, `cairn/manifest.yml`), `cairn/JUDGES.md`, `cairn/receipts.json`, the support page (`site/index.html`) and the privacy policy (`site/privacy.html`). If an answer here disagrees with those, they win; fix this file. Support email: [cairn.support.team@gmail.com](mailto:cairn.support.team@gmail.com).

## 1. What does Cairn store, and where?

Everything stays in your own Atlassian site, in Forge storage and in Jira and Confluence properties. It stores: your report setup per epic (program name, period, funder formats, measures) and an index of set-up epics; numbers you enter by hand, with the account ID of the person responsible and any note; links between an epic and its report pages, the chosen space, build times and the keys of tasks Cairn created; the ID of the Participants field; and, for the sample loader, a job record with the account ID of whoever started it. Cairn does not keep a copy of your work items. It reads them from Jira each time you open the panel or build a report. Reports contain counts, issue keys and links. Full detail: [PRIVACY.md](PRIVACY.md).

## 2. Does Cairn send my data anywhere?

No. Cairn has no external network access (the manifest declares no external egress). The one exception to "nobody but Atlassian" is the Forge logs the developer can read, which may contain issue keys, page IDs and error messages from Jira or Confluence. If you use the optional Rovo agent, the short result Cairn returns to it is passed to Atlassian's Rovo, which writes the reply under Atlassian's own terms. The agent may only use figures Cairn returns, and it is told not to invent stories, quotes, names or events; where a real example belongs it leaves a placeholder for you to fill in. Report CI can catch an unbacked number in a pasted draft but cannot catch an invented anecdote with no number in it, so read any draft before you send it.

## 3. Which permissions (scopes) does Cairn ask for, and why?

Cairn asks for nine: `read:jira-work` and `write:jira-work` (read the epic and its work, create gap tasks and sample work items, save setup as issue properties), `read:jira-user` (your name and time zone, and the names of people a task goes to), `read:page:confluence` and `write:page:confluence` (build and refresh report pages, read them back for Report CI), `read:space:confluence` (list spaces you can pick), `storage:app` (Forge storage for setup and links), and two that only the optional sample needs: `manage:jira-project` (create the sample project) and `manage:jira-configuration` (create the Participants field and add it to screens). Cairn acts as the signed-in user wherever it can. The per-scope table is in [LISTING_SCAFFOLD.md](LISTING_SCAFFOLD.md).

## 4. I can't find the Cairn panel on my epic.

Open the epic in Jira. In the right-hand sidebar the card is called **Cairn** (funder reports); on some sites it sits behind the small app-actions icon under the epic title, next to the **+** button. The panel only appears on epics, not on tasks or stories. The Report CI check, by contrast, appears on every Confluence page and says so when the page was not built by Cairn.

## 5. Why does a number show "Missing"?

Cairn found nothing in Jira that counts toward that measure yet. The line says why: no data in Jira yet, not measured yet, or a value is needed. A count of zero is shown as missing, not as a silent 0, so you confirm it. Open the epic's Cairn panel, find the measure under **What's missing**, pick who it is for if you like, and click the button (it reads "Ask someone to log it" until you pick a person). Cairn creates a Jira task under the epic, labeled `cairn-gap`, for your team to assign. Once that work is logged in Jira and you press **Refresh**, the line shows its number. The funder card changes from Gaps to Ready when every required measure has one.

## 6. What does Report CI check, and what does it not check?

It re-reads a Confluence page Cairn built, recomputes every measure from Jira, and compares. It flags a figure in the report table that someone retyped (for example "says 250, Jira says 214"), and it also reads the written answers: a figure typed into the story of change that Jira doesn't back is flagged (for example "says 230 children; Jira backs 214"). Labels such as "Year 3" are not treated as claims. It does not check numbers written as words ("two hundred and fourteen"). It does not check claims with no number in them, such as a story or a quote. It does not check whether your Jira data is right, and it does not certify a report for any funder. It only works on pages Cairn built.

## 7. Report CI says a number doesn't match Jira, but nobody edited the page.

Jira can move underneath a page. In one test, a report built before a new gap task existed failed because the counts of added work, open work and people involved had changed in Jira. The check names the measure and shows both values. Press **Refresh** on the epic card to rebuild the report from Jira. Refresh keeps what you typed under the written-answer headings.

## 8. How does Cairn count, and why isn't some work in the totals?

Measures count the direct children of the epic. Sub-tasks, and anything no measure counts, are listed under **Work not counted** on the report instead of being silently included. The three funder formats shipped today (Community Foundation, City Council, Progress summary) each have their own measures. In **Measures** on the epic card you can point any measure at your own labels, issue types, statuses or number field, with a preview, and reset it to Cairn's default.

## 9. I see a warning about a "Participants" field.

The measure "Children enrolled" reads a Jira number field named **Participants**. A Jira administrator can add a number field with that name (Settings, Work items, Custom fields) and put it on the work item screens. If the field exists but is not on the screens, Children enrolled shows Missing. The optional sample creates this field for you, site-wide. It stays until a Jira administrator deletes it.

## 10. Cairn can't save a report to my Confluence space.

Cairn creates pages as the person who clicks the button, so that person needs permission to add pages in the space. Pick another space in the panel, or ask a space admin to grant page creation.

## 11. What is the sample data, and how do I remove it?

It is a made-up literacy program, "Reading Buddies", used only to try Cairn. Its Jira work items carry the label `cairn-sample`, reports built from it carry a "Sample data" banner, and the home page shows a Sample programme lozenge. If you can create projects, Cairn makes a project named "Reading Buddies (Cairn sample)". If you can't, it adds a sample epic to one of your existing projects. To remove it, delete the sample epic and its work items, or the whole sample project only if Cairn made it (never delete a project that holds your real work), and delete any report pages you built from it. The Participants field is not removed with them.

## 12. How do I remove Cairn?

An Atlassian site admin uninstalls the app from the site. Atlassian then soft-deletes Cairn's Forge storage for the site and keeps it for a limited retention period (28 days per Atlassian's documentation when checked 10 December 2026) before destroying it. Things that are ordinary Jira and Confluence content stay until you delete them: report pages, gap tasks, any sample work, and the properties Cairn saved on the epic and the report page. The Participants field also stays until a Jira administrator deletes it.
