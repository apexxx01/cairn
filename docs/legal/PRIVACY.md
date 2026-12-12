> Source of truth: site/privacy.html and site/terms.html; regenerate this file when they change.

# Cairn privacy policy

Updated 10 December 2026

Cairn is made by an independent developer. In this policy "I" and "Cairn" mean that developer and the app.

On this page: What Cairn reads · What Cairn writes · What Cairn stores · How long data is kept · Rovo · Sharing · Your rights · Security · Changes

## The short version

- Cairn is an Atlassian Forge app. It runs on Atlassian's infrastructure.
- Cairn has no external network access. Your data is not sent to me or to anyone outside Atlassian.
- Cairn does not use your data for advertising, analytics or profiling, and I do not train any AI model on it.
- I can't see your Jira or Confluence content. I only see what you choose to send me, such as a support email.

One exception: the Forge logs that I can read may contain issue keys, page IDs and error messages returned by Jira or Confluence. They are not used for anything but fixing bugs.

## What Cairn reads

| Where | What | Why |
|---|---|---|
| Jira work items | In the epic you open Cairn on: summary, status, type, dates, labels, assignee (name and account ID) and parent. | To count the numbers in a funder report and link each one to the Jira search that finds the same items. |
| Jira people | Your account ID, display name and time zone, and the display name of anyone a suggested task would go to. | To work out reporting periods in your time zone and to say who a missing-data task is for. |
| Confluence | The spaces you can see and the report pages Cairn built. | To let you choose where reports go, and to check a report page against Jira (Report CI). |

## What Cairn writes

- Confluence report pages, created or updated as you, only when you ask.
  Each report page ends with an evidence appendix that copies the titles of up to ten Jira work items per figure onto the page, so a reader without Jira access can see what backed each number. Anyone who can open the page can read those titles. Read them before you share a report outside your team, and keep names of children or families out of work item titles.
- Jira tasks, only when you click to create one.
- If you load the optional sample: a Jira project (or, if you can't create projects, a sample epic inside one of your projects) with work items labeled `cairn-sample`. These items are created by the Cairn app account.
- The sample also creates a site-wide number field called **Participants** and adds it to work item screens. The field's description says it is also used by the sample data. It is site-wide and stays until a Jira administrator deletes it.

## What Cairn stores

Everything stays inside your own Atlassian site, in Forge storage and in Jira and Confluence properties. Nothing is stored anywhere else.

- Your report setup for each epic: the program name, period, funder formats and measures, plus an index of the epics you have set up.
- Any numbers you enter by hand, with the account ID of the person responsible, the display name of the person who entered the number, and any note you add.
- Links between an epic and the report pages built for it, the space you chose, when each report was built, and the keys of any tasks Cairn created.
- The ID of the Participants field.
- For the sample loader: a job record that includes the account ID of the person who started it.

Cairn reads your work items from Jira each time you open the panel or build a report. It does not keep a copy of them in its own storage. Reports contain counts, issue keys and links.

## How long data is kept

- **Forge storage.** When Cairn is uninstalled from your site, Atlassian soft-deletes its storage for that site and keeps it for a limited retention period before destroying it. Atlassian's Forge documentation currently gives that period as 28 days (checked 10 December 2026). See [Data lifecycle for Forge-hosted storage](https://developer.atlassian.com/platform/forge/storage-reference/hosted-storage-data-lifecycle/).
- **Jira and Confluence properties.** Cairn's links and setup are also saved as properties on the epic and the report page. These may remain after an uninstall. Delete the epic or the page to remove them.
- **Reports and tasks.** Pages and tasks Cairn created are ordinary Confluence and Jira content. Delete them as you would any page or work item.

## Rovo

Cairn includes an optional Rovo agent. If you ask it to build a report or say what is missing, the figures it returns are passed to Atlassian's Rovo, which writes the reply. That is handled by Atlassian under its own terms and AI policies, not by me. Nothing goes to any other service.

## Sharing

Cairn shares nothing with third parties. Hosting and storage are provided by Atlassian under Atlassian's own terms and privacy policy, including data residency. Atlassian's documentation says Forge-hosted storage is kept in the same location as the host Atlassian app.

## Your rights

Your Jira and Confluence content is controlled by you and your site administrators. To ask what I hold about you, to correct it, or to have it deleted, email [cairn.support.team@gmail.com](mailto:cairn.support.team@gmail.com). The only personal data I knowingly hold is what you email me, and I delete it on request. If you install Cairn from the Atlassian Marketplace, Atlassian may also give me basic license and contact details for that installation.

## Security

Cairn uses Atlassian's Forge permission model. It acts with the permissions shown on its install screen, as the signed-in user wherever possible. Two of those permissions, `manage:jira-project` and `manage:jira-configuration`, exist only for the optional sample loader (creating the sample project and the Participants field); building reports, Report CI and gap tasks do not use them. Report a security problem to the support email.

## Changes

If this policy changes in a way that matters, I will update the date at the top.

---

Contact: [cairn.support.team@gmail.com](mailto:cairn.support.team@gmail.com)
