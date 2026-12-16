// Titles are composed exclusively of known role, seniority and technology terms.
// A raw title, label or excerpt may itself include pay, prose or a contact.
const vocabulary = [
  "AI", "Amazon", "Connect", "Customer", "Experience", "Android", "Angular", "Analytics", "API", "AWS", "Azure", "Backend", "BI", "Business",
  "Cloud", "Consultant", "CTO", "Data", "Database", "Developer", "DevOps", "Design", "Designer",
  "Django", "Docker", "Engineer", "Engineering", "Embedded", "Flutter", "Frontend", "Full Stack",
  "Go", "Graduate", "Programme", "Program", "iOS", "Ionic", "Intern", "Internship", "Java", "JavaScript", "Junior", "Kotlin",
  "Laravel", "Lead", "LLM", "Machine Learning", "Manager", "Mid", "ML", "Mobile", "Native",
  "Next.js", "Node.js", ".NET", "Operations", "PHP", "Platform", "Principal", "Product", "Project",
  "Python", "QA", "React", "Rails", "Ruby", "Rust", "SAP", "Science", "Scientist", "Security",
  "Senior", "Software", "Solutions", "Specialist", "Spring", "SQL", "SRE", "Staff", "Support",
  "System", "Systems", "Tech", "Technical", "Tester", "Trainee", "TypeScript", "UI", "UX", "Vue",
  "Web", "Analyst", "Application", "Architect", "Infrastructure", "Reliability", "Site",
  "C#", "C++", "Analista", "Aplicações", "Arquiteto", "Arquiteta", "Automação", "Ciência",
  "Cientista", "Consultor", "Consultora", "Dados", "Desenvolvedor", "Desenvolvedora", "Dev",
  "Desenvolvimento", "Engenheiro", "Engenheira", "Engenharia", "Especialista", "Estágio",
  "Estagiário", "Estagiária", "Gerente", "IA", "Infraestrutura", "Líder", "Pleno", "Produto",
  "Programador", "Programadora", "Qualidade", "Segurança", "Sistemas", "Soluções", "Suporte",
  "Técnico", "Técnica", "Testes",
];
const words = new Map(vocabulary.map(word => [fold(word), word]));
for (const [alias, word] of Object.entries({
  "jr": "Junior", "sr": "Senior", "pl": "Pleno", "golang": "Go", "node": "Node.js",
  "fullstack": "Full Stack", "nodejs": "Node.js", "nextjs": "Next.js",
  "dotnet": ".NET", "csharp": "C#", "reactjs": "React", "vuejs": "Vue",
})) words.set(alias, word);

function fold(text) {
  return text.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase();
}

export function factualTitle(raw) {
  const role = fold(String(raw ?? "").slice(0, 250))
    .replace(/https?:\/\/\S+|\S+@\S+/gu, " ")
    .split(/\s+(?:na|no|at|@|em|—)\s+/u, 1)[0]
    .replace(/\b(back|front)[ -]end\b/gu, "$1end")
    .replace(/\bfull[ -]stack\b/gu, "fullstack")
    .replace(/\bmachine[ -]learning\b/gu, "machine learning");
  const tokens = role.match(/machine learning|node\.js|next\.js|\.net|c\+\+|c#|[a-z]+/gu) ?? [];
  const terms = [...new Set(tokens.map(token => words.get(token)).filter(Boolean))].slice(0, 9);
  return terms.length ? terms.join(" ") : "Technology opportunity";
}

export function factualText(item) {
  const { title, companyName, jobLocation, taxonomy } = item;
  const stack = taxonomy.technologies.map(t => words.get(t) ?? ({
    "react-native": "React Native", gcp: "GCP", mongodb: "MongoDB", mysql: "MySQL",
    postgres: "PostgreSQL", kubernetes: "Kubernetes", redis: "Redis", terraform: "Terraform",
  })[t]).filter(Boolean);
  const facts = [
    title, companyName, jobLocation.displayText,
    taxonomy.employmentTypes.join(" / "), stack.slice(0, 8).join(", "),
  ].filter(Boolean);
  const excerpt = facts.join(" · ");
  return { excerpt, description: excerpt };
}
