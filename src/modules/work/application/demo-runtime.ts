import { developmentWorkflow, initiatives, people, projects, seedIssues, teams } from "../infrastructure/seed";

// Demo fixtures are loaded only through this explicitly isolated runtime module.
export const demoState = {
  workflow: developmentWorkflow,
  initiatives,
  people,
  projects,
  teams,
  issues: [...seedIssues],
};
