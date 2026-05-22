import type { Flowchart } from "./types";

export interface TemplateMeta {
  slug: string;
  name: string;
  description: string;
  chart: Flowchart;
}

const seq = (ids: string[]) => ids.slice(0, -1).map((from, i) => ({ id: `e${i}`, from, to: ids[i + 1] }));

export const TEMPLATES: TemplateMeta[] = [
  {
    slug: "approval-workflow",
    name: "Approval Workflow",
    description: "Submit → review → approve or reject loop.",
    chart: {
      title: "Approval Workflow",
      layout: "LR",
      nodes: [
        { id: "a", kind: "START", label: "Submit request" },
        { id: "b", kind: "REVIEW", label: "Manager reviews" },
        { id: "c", kind: "DECISION", label: "Approved?", shape: "diamond" },
        { id: "d", kind: "DONE", label: "Notify requester" },
        { id: "e", kind: "REJECT", label: "Send revision" },
      ],
      edges: [
        { id: "e1", from: "a", to: "b" },
        { id: "e2", from: "b", to: "c" },
        { id: "e3", from: "c", to: "d", label: "yes" },
        { id: "e4", from: "c", to: "e", label: "no" },
        { id: "e5", from: "e", to: "a" },
      ],
    },
  },
  {
    slug: "skill-tree",
    name: "Skill Tree",
    description: "Branching skills unlocking from a root.",
    chart: {
      title: "Skill Tree",
      layout: "TB",
      nodes: [
        { id: "r", kind: "ROOT", label: "Foundations" },
        { id: "a", label: "Frontend" },
        { id: "b", label: "Backend" },
        { id: "a1", label: "React" },
        { id: "a2", label: "Animation" },
        { id: "b1", label: "Databases" },
        { id: "b2", label: "APIs" },
      ],
      edges: [
        { id: "e1", from: "r", to: "a" },
        { id: "e2", from: "r", to: "b" },
        { id: "e3", from: "a", to: "a1" },
        { id: "e4", from: "a", to: "a2" },
        { id: "e5", from: "b", to: "b1" },
        { id: "e6", from: "b", to: "b2" },
      ],
    },
  },
  {
    slug: "product-development",
    name: "Product Development",
    description: "Idea to ship pipeline.",
    chart: {
      title: "Product Development",
      layout: "LR",
      nodes: [
        { id: "a", kind: "IDEATE", label: "Discovery" },
        { id: "b", kind: "DESIGN", label: "Prototype" },
        { id: "c", kind: "BUILD", label: "Implement" },
        { id: "d", kind: "TEST", label: "QA" },
        { id: "e", kind: "SHIP", label: "Release" },
      ],
      edges: seq(["a", "b", "c", "d", "e"]),
    },
  },
  {
    slug: "project-breakdown",
    name: "Project Breakdown",
    description: "Top-down task decomposition.",
    chart: {
      title: "Project Breakdown",
      layout: "TB",
      nodes: [
        { id: "p", kind: "PROJECT", label: "Launch site" },
        { id: "a", label: "Design" },
        { id: "b", label: "Engineering" },
        { id: "c", label: "Content" },
        { id: "a1", label: "Wireframes" },
        { id: "b1", label: "Frontend" },
        { id: "b2", label: "Backend" },
        { id: "c1", label: "Copy" },
      ],
      edges: [
        { id: "e1", from: "p", to: "a" },
        { id: "e2", from: "p", to: "b" },
        { id: "e3", from: "p", to: "c" },
        { id: "e4", from: "a", to: "a1" },
        { id: "e5", from: "b", to: "b1" },
        { id: "e6", from: "b", to: "b2" },
        { id: "e7", from: "c", to: "c1" },
      ],
    },
  },
  {
    slug: "app-user-flow",
    name: "App User Flow",
    description: "Onboarding to first action.",
    chart: {
      title: "App User Flow",
      layout: "LR",
      nodes: [
        { id: "a", kind: "ENTRY", label: "Visit landing" },
        { id: "b", kind: "AUTH", label: "Sign up" },
        { id: "c", kind: "CHECK", label: "Verified?", shape: "diamond" },
        { id: "d", label: "Onboard" },
        { id: "e", label: "Send verify email" },
        { id: "f", kind: "GOAL", label: "First action" },
      ],
      edges: [
        { id: "e1", from: "a", to: "b" },
        { id: "e2", from: "b", to: "c" },
        { id: "e3", from: "c", to: "d", label: "yes" },
        { id: "e4", from: "c", to: "e", label: "no" },
        { id: "e5", from: "d", to: "f" },
      ],
    },
  },
  {
    slug: "lifecycle-diagram",
    name: "Lifecycle Diagram",
    description: "Stage-by-stage lifecycle states.",
    chart: {
      title: "Customer Lifecycle",
      layout: "LR",
      nodes: [
        { id: "a", kind: "STAGE 01", label: "Awareness" },
        { id: "b", kind: "STAGE 02", label: "Consideration" },
        { id: "c", kind: "STAGE 03", label: "Purchase" },
        { id: "d", kind: "STAGE 04", label: "Retention" },
        { id: "e", kind: "STAGE 05", label: "Advocacy" },
      ],
      edges: seq(["a", "b", "c", "d", "e"]),
    },
  },
  {
    slug: "hiring-workflow",
    name: "Hiring Workflow",
    description: "Applicant tracking pipeline.",
    chart: {
      title: "Hiring Workflow",
      layout: "TB",
      nodes: [
        { id: "a", kind: "APPLY", label: "Application received" },
        { id: "b", kind: "SCREEN", label: "Resume screen" },
        { id: "c", kind: "INTERVIEW", label: "Phone screen" },
        { id: "d", kind: "INTERVIEW", label: "Onsite" },
        { id: "e", kind: "DECISION", label: "Offer?", shape: "diamond" },
        { id: "f", kind: "HIRE", label: "Send offer" },
        { id: "g", kind: "REJECT", label: "Send rejection" },
      ],
      edges: [
        { id: "e1", from: "a", to: "b" },
        { id: "e2", from: "b", to: "c" },
        { id: "e3", from: "c", to: "d" },
        { id: "e4", from: "d", to: "e" },
        { id: "e5", from: "e", to: "f", label: "yes" },
        { id: "e6", from: "e", to: "g", label: "no" },
      ],
    },
  },
];

export const getTemplate = (slug: string) => TEMPLATES.find((t) => t.slug === slug);

export const SAMPLE_CHART: Flowchart = TEMPLATES[0].chart;
