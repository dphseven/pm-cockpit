# Development To-Dos

- To-dos
  - [x] The sync-status-badge seems to always be displayed. If that is the case, please remove it; otherwise, tell me when it's displayed
  - [x] Simplify the status filter to Pending | Done. Pending should show everything that isn't done

- Notes: Lots of normal word processing-oriented behaviors aren't really implemented. Examples follow:
  - [x] When the note starts with a bullet point, it can't be removed via backspace
  - [x] There are others I can't find right now. Is there any way to identify the common behaviors and audit what the app does?

- Discovery
  - [x] The Linked Problem Tags field in Add/Edit Interview Session doesn't seem very useful. I haven't used it yet on the job. When it has non-whitespace characters, it displays with a white background even in a dark theme. I wonder if it should be a typeahead list for Problem entity items
  - [x] There's too much data in the Upcoming cards. They really just need to contain: The person's name, the topic, the interviewer, and status + date. Update them to reflect as follows, with each bullet reflecting a "row"
    - Name (title row)
    - Topic
    - PM (in text not pill)
    - Status + Date
    - Commands
  - [ ] Customer Persona field is not relevant to all Discovery Types (most notably Telemetry, but also Competitive perhaps)

- Problems & Opportunities
  - [ ] In each P&O item, there is a [Customer Discovery|Internal Stakeholder] header. If it's an Opportunity, it also declares that in a pill. Refactor this so that each item has as header: [Customer Problem|Customer Opportunity|Internal Problem|Internal Opportunity]. Do a similar refactor in the details view
  - [ ] 


