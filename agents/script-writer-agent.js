const { Logger } = require('../utils/logger');
const { AITextService } = require('../utils/ai-text-service');
const { analyzeRepetition, analyzeSubstance, targetMinutes } = require('../utils/script-quality');

class ScriptWriterAgent {
  constructor(db, credentials) {
    this.db = db;
    this.credentials = credentials;
    this.logger = new Logger('ScriptWriter');
    this.templates = this.loadTemplates();
    this.aiTextService = new AITextService(credentials?.credentials || credentials || {});
  }

  async initialize() {
    this.logger.info('Initializing Script Writer Agent...');
    return true;
  }

  loadTemplates() {
    return {
      tutorial: {
        structure: ['hook', 'introduction', 'problem', 'solution_steps', 'demonstration', 'recap', 'cta'],
        tone: 'educational',
        pacing: 'moderate'
      },
      explainer: {
        structure: ['hook', 'question', 'background', 'explanation', 'examples', 'implications', 'summary', 'cta'],
        tone: 'informative',
        pacing: 'steady'
      },
      list: {
        structure: ['hook', 'introduction', 'list_items', 'bonus_item', 'summary', 'cta'],
        tone: 'engaging',
        pacing: 'quick'
      },
      review: {
        structure: ['hook', 'introduction', 'overview', 'pros', 'cons', 'comparison', 'verdict', 'cta'],
        tone: 'analytical',
        pacing: 'detailed'
      },
      story: {
        structure: ['hook', 'setup', 'conflict', 'journey', 'climax', 'resolution', 'lesson', 'cta'],
        tone: 'narrative',
        pacing: 'dynamic'
      }
    };
  }

  async generateScript(strategy) {
    try {
      this.logger.info(`Generating script for: ${strategy.topic}`);
      
      const template = this.templates[strategy.contentType.toLowerCase()] || this.templates.explainer;
      const aiScript = await this.generateScriptWithAI(strategy, template);
      if (aiScript) {
        aiScript.fullScript = this.formatFullScript(aiScript);
        await this.db.saveScript(aiScript);
        this.logger.info(`Script generated with AI provider: ${aiScript.title}`);
        return aiScript;
      }
      
      this.logger.info('Using template script generation');
      // Generate script components
      const hook = await this.generateHook(strategy);
      const introduction = await this.generateIntroduction(strategy);
      const mainContent = await this.generateMainContent(strategy, template);
      const conclusion = await this.generateConclusion(strategy);
      const cta = await this.generateCTA(strategy);

      // Assemble complete script
      const script = {
        title: await this.generateTitle(strategy),
        hook,
        introduction,
        mainContent,
        conclusion,
        callToAction: cta,
        duration: this.estimateDuration(mainContent),
        tone: template.tone,
        pacing: template.pacing,
        keywords: strategy.keywords,
        claims: [],
        metadata: {
          strategy: strategy,
          generatedAt: new Date().toISOString(),
          version: '1.0',
          generationSource: 'template',
          scriptSource: { provider: 'Template', model: null, local: true }
        }
      };
      script.metadata.substance = analyzeSubstance(script, { length: strategy.requestedLength || process.env.DEFAULT_VIDEO_LENGTH || '8-12 minutes' });

      // Format for readability
      script.fullScript = this.formatFullScript(script);
      
      // Save to database
      await this.db.saveScript(script);
      
      this.logger.info(`Script generated: ${script.title}`);
      return script;
    } catch (error) {
      this.logger.error('Failed to generate script:', error);
      throw error;
    }
  }

  async generateScriptWithAI(strategy, template) {
    if (!this.aiTextService.isAvailable()) {
      this.logger.info('Using template script generation because no AI text provider is configured');
      return null;
    }

    const prompt = `You are writing a YouTube script plan.
Return only valid JSON with this exact shape:
{
  "title": "compelling title under 100 characters",
  "thumbnailText": "2-4 word curiosity text for the thumbnail, NOT the title (e.g. 'TIME STOPS?', 'IT NEVER ENDS')",
  "thumbnailTextAlternates": ["second 2-4 word option", "third 2-4 word option"],
  "hook": "opening hook in one sentence",
  "introduction": "2-4 spoken sentences of context/background that set up the question WITHOUT repeating the title",
  "sections": [
    { "title": "section title", "content": ["spoken narration sentence or short paragraph"], "duration": 60 }
  ],
  "conclusion": { "recap": ["1-3 spoken sentences that land the payoff in fresh words"], "finalThought": "one memorable closing line or open question" },
  "cta": "clear call to action",
  "claims": [
    { "text": "specific factual claim a reviewer must verify", "riskLevel": "standard|high", "sourceUrls": ["exact supplied source URL"] }
  ]
}

Topic: ${strategy.topic}
Style/content type: ${strategy.contentType}
Angle: ${strategy.angle}
Target audience: ${strategy.targetAudience}
Desired length: ${strategy.requestedLength || process.env.DEFAULT_VIDEO_LENGTH || '8-12 minutes'}
Tone: ${template.tone}
Pacing: ${template.pacing}
Brand voice: ${strategy.brandVoice || 'clear, credible, and engaging'}
Channel goal: ${strategy.channelGoal || 'help the viewer understand and act'}
Channel value proposition: ${strategy.channelValueProposition || 'give the viewer practical value'}
Editorial rationale: ${strategy.planRationale || 'fit the selected topic and audience'}
Channel constraints: ${strategy.channelConstraints || 'none beyond the factual-safety rules below'}
Preferred call to action: ${strategy.callToAction || 'invite the viewer to subscribe'}
Keywords: ${(strategy.keywords || []).join(', ')}
Research sources: ${JSON.stringify(this.compactResearchSources(strategy.researchSources))}
When Research sources include summary, keyPoints or excerpt text, build the script from those facts (the news story, background references and NASA pages) and explain them in plain language; you may add widely known background science, but never invent new numbers, quotes or events.
Narrative structure (this is a documentary-style narration, not a news bulletin): 1) curiosity hook, 2) context/background, 3) the how/why explanation of the science or mechanism, 4) surprising or counter-intuitive facts, 5) implications for people/the future, 6) open questions scientists still debate, 7) payoff that answers the hook. Each section must add NEW information. Do not restate the headline or the title: mention the title phrase at most once in the whole narration, never start consecutive sentences the same way, and never repeat a sentence or a fact. Write section content as natural spoken sentences (no bullet fragments, no "In this section", no "Section 1").
Avoid fabricated statistics, unsupported claims, and fake urgency. List every externally verifiable factual claim in claims. Use only exact URLs from Research sources; use an empty sourceUrls array when the supplied sources do not support a claim.
Packaging: the title, thumbnailText, hook and the first 15 seconds of the first section must all make the SAME curiosity promise (curiosity-driven but honest, never misleading), and the script must clearly pay that promise off before the end.${this.aiTextService.searchGroundingEnabled ? '\nUse Google Search to check that facts are current as of today; prefer leaving out a claim over stating one you could not verify.' : ''}`;

    const writeOptions = { maxTokens: Number(process.env.SCRIPT_MAX_TOKENS) || 4000, temperature: 0.7, grounding: true };
    const substanceOptions = { length: strategy.requestedLength || process.env.DEFAULT_VIDEO_LENGTH || '8-12 minutes' };
    const candidates = [];
    const consider = (script, label) => {
      if (!script) return null;
      script.metadata.substance = analyzeSubstance(script, substanceOptions);
      candidates.push(script);
      this.logger.info(`Script substance (${label}): ${script.metadata.substance.score}/100${script.metadata.substance.passed ? '' : ` — ${script.metadata.substance.issues.join(' ')}`}`);
      return script;
    };

    let draft = null;
    try {
      const response = await this.aiTextService.generateText(prompt, writeOptions);
      const source = this.aiTextService.lastSource || null;
      const groundingSources = this.aiTextService.lastGrounding?.sources || [];
      let parsed = this.parseAIJsonResponse(response);
      parsed = await this.fixRepetitiveScript(parsed, prompt);
      draft = consider(this.buildAIScript(parsed, strategy, template, source, groundingSources), 'first draft');
    } catch (error) {
      this.logger.warn(`AI script generation failed: ${error.message}`);
    }

    if (draft && !draft.metadata.substance.passed) {
      try {
        const rewritePrompt = `${prompt}

Your previous draft was REJECTED as too thin to publish:
${draft.metadata.substance.issues.map(issue => `- ${issue}`).join('\n')}

Facts you MUST use (explain each in plain spoken language, with the real numbers and names):
${this.researchFactList(strategy.researchSources).join('\n') || '- Use well-established background science about the topic: real numbers, names of missions, scientists, places and measurements.'}

Rewrite the full script into the same JSON shape. Every section needs at least 4 full spoken sentences that each teach something concrete (a number, a name, a mechanism or a consequence). Never describe the video ("this section covers", "let's explore", "we will discuss") — just tell the story.`;
        const response = await this.aiTextService.generateText(rewritePrompt, { ...writeOptions, temperature: 0.8 });
        const parsed = this.parseAIJsonResponse(response);
        consider(this.buildAIScript(parsed, strategy, template, this.aiTextService.lastSource || draft.metadata.scriptSource, draft.metadata.groundingSources || []), 'substance rewrite');
      } catch (error) {
        this.logger.warn(`Substance rewrite failed: ${error.message}`);
      }
    }

    // Small local models (Ollama qwen3:8b) write far better section by section.
    if (!candidates.some(item => item.metadata.substance.passed)) {
      const local = await this.generateChunkedLocalScript(strategy, template).catch(error => {
        this.logger.warn(`Local chunked script generation failed: ${error.message}`);
        return null;
      });
      consider(local, 'local chunked');
    }

    if (!candidates.length) return null;
    const best = candidates.find(item => item.metadata.substance.passed)
      || candidates.slice().sort((a, b) => b.metadata.substance.score - a.metadata.substance.score)[0];
    const sourceLabel = best.metadata.scriptSource ? `${best.metadata.scriptSource.provider} ${best.metadata.scriptSource.model || ''}`.trim() : this.aiTextService.providerName;
    this.logger.info(`Using AI script generation via ${sourceLabel}`);
    return best;
  }

  researchFactList(sources = []) {
    const facts = [];
    for (const source of Array.isArray(sources) ? sources.slice(0, 8) : []) {
      const label = source.publisher || source.title || source.url || 'source';
      for (const point of (Array.isArray(source.keyPoints) ? source.keyPoints : []).slice(0, 6)) facts.push(`- ${String(point).slice(0, 300)} (${label})`);
      if (source.summary) facts.push(`- ${String(source.summary).slice(0, 400)} (${label})`);
      else if (source.excerpt) facts.push(`- ${String(source.excerpt).slice(0, 500)} (${label})`);
    }
    return facts.slice(0, 30);
  }

  buildAIScript(parsed, strategy, template, source, groundingSources = []) {
    const sections = this.normalizeAISections(parsed?.sections, strategy);
    if (!parsed?.title || !parsed?.hook || sections.length === 0) {
      throw new Error('AI script response missing required fields');
    }
    const thumbnailTexts = [parsed.thumbnailText, ...(Array.isArray(parsed.thumbnailTextAlternates) ? parsed.thumbnailTextAlternates : [])]
      .map(text => String(text || '').replace(/\s+/g, ' ').trim().split(' ').slice(0, 5).join(' ').slice(0, 40))
      .filter(Boolean)
      .filter((text, index, list) => list.findIndex(other => other.toLowerCase() === text.toLowerCase()) === index)
      .slice(0, 3);
    const introduction = this.normalizeAIIntroduction(parsed.introduction);
    const conclusion = this.normalizeAIConclusion(parsed.conclusion);
    return {
      title: String(parsed.title).slice(0, 100),
      ...(thumbnailTexts.length ? { thumbnailText: thumbnailTexts[0], thumbnailTexts } : {}),
      hook: this.normalizeAIHook(parsed.hook),
      // Never pad AI scripts with template filler: missing intro/outro stay empty.
      introduction: introduction || { greeting: '', topicIntro: '', valueProposition: '', credibility: '', duration: '0:05-0:30', source: 'ai' },
      mainContent: {
        sections,
        totalDuration: this.calculateSectionsDuration(sections)
      },
      conclusion: conclusion || { type: 'conclusion', title: 'Wrapping Up', recap: [], finalThought: '', duration: '30 seconds', source: 'ai' },
      callToAction: this.normalizeAICTA(parsed.cta, strategy),
      duration: this.estimateDuration({ sections }),
      tone: template.tone,
      pacing: template.pacing,
      keywords: strategy.keywords || [],
      claims: this.normalizeAIClaims(parsed.claims, strategy.researchSources || []),
      metadata: {
        strategy,
        generatedAt: new Date().toISOString(),
        version: '1.0',
        generationSource: 'ai',
        scriptSource: source || { provider: this.aiTextService.providerName, model: this.aiTextService.model || null, local: Boolean(this.aiTextService.isLocalProvider) },
        ...(groundingSources.length ? { groundingSources } : {})
      }
    };
  }

  // Outline first, then one short prompt per section: fits 8B local models.
  async generateChunkedLocalScript(strategy, template) {
    const service = this.aiTextService;
    if (typeof service.generateLocalText !== 'function') return null;
    if (typeof service.hasLocalWriter === 'function' && !(await service.hasLocalWriter())) {
      this.logger.warn('No local Ollama model available for the script fallback');
      return null;
    }
    const facts = this.researchFactList(strategy.researchSources).join('\n');
    const minutes = targetMinutes(strategy.requestedLength || process.env.DEFAULT_VIDEO_LENGTH || '8-12 minutes') || 8;
    const sectionCount = Math.max(3, Math.min(8, Math.round(minutes / 1.5)));
    const wordsPerSection = Math.max(120, Math.round((minutes * 140) / (sectionCount + 1)));
    this.logger.info(`Writing script section by section with the local model (${sectionCount} sections)`);
    const outlineText = await service.generateLocalText(`Plan a documentary-style YouTube narration about: ${strategy.topic}
Angle: ${strategy.angle || 'explain it clearly'}
Facts available:
${facts || '- (use well-established science)'}

Return ONLY JSON: {"title":"honest curiosity title under 90 chars","thumbnailText":"2-4 words","hook":"one gripping opening sentence","introduction":"3 spoken sentences of context","sections":[{"title":"short heading","focus":"the specific facts/question this part explains"}],"conclusion":{"recap":["2 sentences that pay off the hook"],"finalThought":"one open question"},"cta":"short call to action"}
Use exactly ${sectionCount} sections following: context, how/why it works, surprising facts, implications, open questions, payoff.`, { maxTokens: 1500, temperature: 0.6 });
    const outline = this.parseAIJsonResponse(outlineText);
    const plan = (Array.isArray(outline?.sections) ? outline.sections : []).slice(0, sectionCount);
    if (!outline?.title || !plan.length) throw new Error('local outline missing title or sections');
    const sections = [];
    for (const [index, section] of plan.entries()) {
      const previous = sections.map(item => item.title).join('; ');
      const text = await service.generateLocalText(`You are narrating part ${index + 1} of ${plan.length} of a documentary video "${outline.title}".
This part: "${section.title}" — ${section.focus || ''}
Already covered (do NOT repeat): ${previous || 'only the introduction'}
Facts you can use:
${facts || '- (use well-established science)'}

Write about ${wordsPerSection} words of spoken narration as plain paragraphs (no headings, no lists, no JSON). Use concrete numbers, names and mechanisms. Never say "this section", "let's explore" or "we will discuss"; never mention the video itself.`, { maxTokens: Math.round(wordsPerSection * 2.2), temperature: 0.7 });
      const paragraphs = String(text || '')
        .replace(/^#+.*$/gm, '')
        .split(/\n\s*\n/)
        .map(item => item.replace(/\s+/g, ' ').trim())
        .filter(item => item.split(' ').length >= 5);
      if (paragraphs.length) sections.push({ title: section.title, content: paragraphs, duration: Math.round(wordsPerSection / 2.4) });
    }
    if (!sections.length) throw new Error('local model returned no narration');
    return this.buildAIScript({ ...outline, sections }, strategy, template, service.lastSource || { provider: 'Ollama (local)', model: null, local: true });
  }

  parseAIJsonResponse(response) {
    const text = String(response || '').trim();
    const withoutFences = text
      .replace(/^```(?:json)?\s*/i, '')
      .replace(/```$/i, '')
      .trim();

    try {
      return JSON.parse(withoutFences);
    } catch (error) {
      const match = withoutFences.match(/\{[\s\S]*\}/);
      if (!match) {
        throw error;
      }
      return JSON.parse(match[0]);
    }
  }

  normalizeAIHook(hook) {
    const text = typeof hook === 'object' && hook !== null ? hook.text : hook;
    return {
      type: 'ai',
      text: String(text).trim(),
      duration: '0:00-0:05'
    };
  }

  normalizeAISections(sections, strategy) {
    if (!Array.isArray(sections)) {
      return [];
    }

    return sections
      .slice(0, 8)
      .map((section, index) => {
        const rawContent = Array.isArray(section.content)
          ? section.content
          : [section.content || section.summary || section.description];
        const content = rawContent
          .filter(Boolean)
          .map(line => String(line).trim())
          .filter(Boolean);

        return {
          type: 'ai_generated',
          title: String(section.title || `${strategy.topic} Part ${index + 1}`).trim(),
          content,
          duration: parseInt(section.duration, 10) || 60
        };
      })
      .filter(section => section.title && section.content.length > 0);
  }

  normalizeAIClaims(claims, sources) {
    if (!Array.isArray(claims)) return [];
    const allowedUrls = new Set((sources || []).map(source => source.url));
    return claims.slice(0, 25).map(item => ({
      text: String(item?.text || item?.claim || '').trim().slice(0, 1000),
      riskLevel: item?.riskLevel === 'high' ? 'high' : 'standard',
      sourceUrls: [...new Set((Array.isArray(item?.sourceUrls) ? item.sourceUrls : [])
        .map(url => String(url))
        .filter(url => allowedUrls.has(url)))]
    })).filter(item => item.text);
  }

  normalizeAICTA(cta, strategy) {
    if (cta && typeof cta === 'object') {
      return {
        type: 'call_to_action',
        subscribe: String(cta.subscribe || cta.text || `Subscribe for more on ${strategy.topic}.`),
        like: String(cta.like || 'Like this video if it helped.'),
        comment: String(cta.comment || `Share your experience with ${strategy.topic} in the comments.`),
        nextVideo: String(cta.nextVideo || 'Watch the next related video for more context.'),
        duration: '15 seconds'
      };
    }

    return {
      type: 'call_to_action',
      subscribe: String(cta || `Subscribe for more practical videos about ${strategy.topic}.`),
      like: 'Like this video if it helped.',
      comment: `Share your experience with ${strategy.topic} in the comments.`,
      nextVideo: 'Watch the next related video for more context.',
      duration: '15 seconds'
    };
  }

  // Keeps the prompt within small-model context windows: trimmed text per source.
  compactResearchSources(sources = []) {
    return (Array.isArray(sources) ? sources : []).slice(0, 8).map(source => ({
      title: source.title,
      url: source.url,
      publisher: source.publisher,
      publishedAt: source.publishedAt,
      ...(source.summary ? { summary: String(source.summary).slice(0, 600) } : {}),
      ...(Array.isArray(source.keyPoints) && source.keyPoints.length ? { keyPoints: source.keyPoints.slice(0, 6) } : {}),
      ...(source.excerpt ? { excerpt: String(source.excerpt).slice(0, 1500) } : {})
    }));
  }

  normalizeAIIntroduction(intro) {
    const text = typeof intro === 'string' ? intro : (intro && typeof intro === 'object' ? [intro.text, intro.topicIntro, intro.context].filter(Boolean).join(' ') : '');
    const clean = String(text || '').replace(/\s+/g, ' ').trim();
    if (!clean) return null;
    return { greeting: '', topicIntro: clean, valueProposition: '', credibility: '', duration: '0:05-0:30', source: 'ai' };
  }

  normalizeAIConclusion(conclusion) {
    if (!conclusion) return null;
    const recap = (typeof conclusion === 'string' ? [conclusion] : Array.isArray(conclusion.recap) ? conclusion.recap : [conclusion.recap])
      .map(line => String(line || '').trim())
      .filter(Boolean);
    const finalThought = typeof conclusion === 'object' ? String(conclusion.finalThought || '').trim() : '';
    if (!recap.length && !finalThought) return null;
    return { type: 'conclusion', title: 'Wrapping Up', recap, finalThought, duration: '30 seconds', source: 'ai' };
  }

  spokenText(parsed = {}) {
    const intro = typeof parsed.introduction === 'string' ? parsed.introduction : '';
    const sections = (Array.isArray(parsed.sections) ? parsed.sections : [])
      .map(section => (Array.isArray(section?.content) ? section.content : [section?.content]).filter(Boolean).join(' '));
    const conclusion = parsed.conclusion && typeof parsed.conclusion === 'object'
      ? [...(Array.isArray(parsed.conclusion.recap) ? parsed.conclusion.recap : []), parsed.conclusion.finalThought]
      : [parsed.conclusion];
    const hook = typeof parsed.hook === 'object' ? parsed.hook?.text : parsed.hook;
    return [hook, intro, ...sections, ...conclusion].filter(item => typeof item === 'string' && item.trim()).join('\n');
  }

  // One AI rewrite when the narration repeats the title, sentences or phrasing.
  async fixRepetitiveScript(parsed, originalPrompt) {
    if (/^(0|false|off|no)$/i.test(String(process.env.SCRIPT_REPETITION_CHECK ?? 'true'))) return parsed;
    const report = analyzeRepetition(this.spokenText(parsed), parsed?.title);
    if (!report.repetitive) return parsed;
    this.logger.warn(`Script is repetitive; asking for one rewrite: ${report.issues.join(' ')}`);
    try {
      const rewritePrompt = `${originalPrompt}

Your previous draft was rejected for being repetitive and robotic:
${report.issues.map(issue => `- ${issue}`).join('\n')}

Previous draft:
${JSON.stringify(parsed)}

Rewrite it into the same JSON shape. Keep the facts and sources, but every sentence must say something new, the title phrase may appear at most once, and the narration should flow like a documentary.`;
      const rewritten = this.parseAIJsonResponse(await this.aiTextService.generateText(rewritePrompt, {
        maxTokens: Number(process.env.SCRIPT_MAX_TOKENS) || 4000,
        temperature: 0.8
      }));
      if (!rewritten?.title || !Array.isArray(rewritten.sections) || !rewritten.sections.length) return parsed;
      const after = analyzeRepetition(this.spokenText(rewritten), rewritten.title);
      if (after.issues.length > report.issues.length) return parsed;
      return rewritten;
    } catch (error) {
      this.logger.warn(`Repetition rewrite failed; keeping first draft: ${error.message}`);
      return parsed;
    }
  }

  async generateTitle(strategy) {
    const templates = [
      `${strategy.angle}`,
      `${strategy.topic}: The Complete Guide`,
      `Everything You Need to Know About ${strategy.topic}`,
      `${strategy.topic} in ${new Date().getFullYear()}: What's Changed?`,
      `The Truth About ${strategy.topic} (Shocking Results)`,
      `How to Master ${strategy.topic} in 30 Days`,
      `${strategy.topic}: Beginner to Expert Guide`
    ];

    // Select based on content type
    if (strategy.contentType === 'Tutorial') {
      return `How to ${strategy.topic}: Step-by-Step Guide`;
    } else if (strategy.contentType === 'List') {
      return `Top 10 ${strategy.topic} Tips You Need to Know`;
    } else if (strategy.contentType === 'Review') {
      return `${strategy.topic} Review: Is It Worth It?`;
    }

    return templates[Math.floor(Math.random() * templates.length)];
  }

  async generateHook(strategy) {
    const hooks = [
      {
        type: 'question',
        text: `Have you ever wondered ${this.generateQuestionAbout(strategy.topic)}?`
      },
      {
        type: 'statistic',
        text: `Did you know that ${this.generateStatistic(strategy.topic)}?`
      },
      {
        type: 'statement',
        text: `${strategy.topic} is about to change everything, and here's why...`
      },
      {
        type: 'challenge',
        text: `Most people think they understand ${strategy.topic}, but they're completely wrong.`
      },
      {
        type: 'promise',
        text: `In the next few minutes, you'll learn exactly how to master ${strategy.topic}.`
      }
    ];

    const selected = hooks[Math.floor(Math.random() * hooks.length)];
    
    return {
      type: selected.type,
      text: selected.text,
      duration: '0:00-0:05'
    };
  }

  generateQuestionAbout(topic) {
    const questions = [
      `why ${topic} is becoming so important`,
      `how ${topic} actually works`,
      `what makes ${topic} different from everything else`,
      `why experts are talking about ${topic}`,
      `how ${topic} could change your life`
    ];
    
    return questions[Math.floor(Math.random() * questions.length)];
  }

  generateStatistic(topic) {
    const stats = [
      `many people are still figuring out how ${topic} works`,
      `the conversation around ${topic} keeps expanding`,
      `experts continue to debate where ${topic} is headed`,
      `people often miss the practical side of ${topic}`,
      `${topic} can be easier to approach with a clear framework`
    ];
    
    return stats[Math.floor(Math.random() * stats.length)];
  }

  async generateIntroduction(strategy) {
    return {
      greeting: "Hey everyone, welcome back to the channel!",
      topicIntro: `Today, we're diving deep into ${strategy.topic}.`,
      valueProposition: `By the end of this video, you'll understand exactly ${this.getValueProposition(strategy)}.`,
      credibility: this.getCredibilityStatement(strategy),
      duration: '0:05-0:20'
    };
  }

  getValueProposition(strategy) {
    const propositions = {
      'Tutorial': `how to implement ${strategy.topic} step by step`,
      'Explainer': `what ${strategy.topic} is and why it matters`,
      'List': `the most important things about ${strategy.topic}`,
      'Review': `whether ${strategy.topic} is right for you`,
      'Story': `the incredible journey of ${strategy.topic}`
    };
    
    return propositions[strategy.contentType] || `everything about ${strategy.topic}`;
  }

  getCredibilityStatement(_strategy) {
    const statements = [
      "I've spent months researching this topic",
      "After working with hundreds of people on this",
      "Based on the latest research and data",
      "Drawing from real-world experience",
      "Using proven methods and strategies"
    ];
    
    return statements[Math.floor(Math.random() * statements.length)];
  }

  async generateMainContent(strategy, template) {
    const sections = [];
    
    for (const section of template.structure) {
      if (!['hook', 'introduction', 'cta'].includes(section)) {
        sections.push(await this.generateSection(section, strategy));
      }
    }
    
    return {
      sections,
      totalDuration: this.calculateSectionsDuration(sections)
    };
  }

  async generateSection(sectionType, strategy) {
    const sectionGenerators = {
      problem: () => this.generateProblemSection(strategy),
      solution_steps: () => this.generateSolutionSteps(strategy),
      demonstration: () => this.generateDemonstration(strategy),
      explanation: () => this.generateExplanation(strategy),
      examples: () => this.generateExamples(strategy),
      list_items: () => this.generateListItems(strategy),
      pros: () => this.generatePros(strategy),
      cons: () => this.generateCons(strategy),
      comparison: () => this.generateComparison(strategy),
      implications: () => this.generateImplications(strategy)
    };

    const generator = sectionGenerators[sectionType];
    
    if (generator) {
      return await generator();
    }
    
    return this.generateGenericSection(sectionType, strategy);
  }

  async generateProblemSection(strategy) {
    return {
      type: 'problem',
      title: 'The Challenge',
      content: [
        `Many people struggle with ${strategy.topic}.`,
        `The main issues are:`,
        `1. Lack of clear information`,
        `2. Complexity and confusion`,
        `3. Not knowing where to start`,
        `But don't worry, we're going to solve all of these today.`
      ],
      visuals: ['Problem illustration', 'Statistics graphic'],
      duration: 30
    };
  }

  async generateSolutionSteps(strategy) {
    const steps = [];
    const numSteps = 3 + Math.floor(Math.random() * 3); // 3-5 steps
    
    for (let i = 1; i <= numSteps; i++) {
      steps.push({
        number: i,
        title: `Step ${i}: ${this.generateStepTitle(strategy.topic, i)}`,
        description: this.generateStepDescription(strategy.topic, i),
        tip: this.generateProTip(strategy.topic)
      });
    }
    
    return {
      type: 'solution_steps',
      title: 'The Solution',
      steps,
      duration: steps.length * 45
    };
  }

  generateStepTitle(topic, stepNumber) {
    const titles = [
      'Research and Preparation',
      'Setting Up the Foundation',
      'Implementation and Execution',
      'Testing and Optimization',
      'Scaling and Automation'
    ];
    
    return titles[stepNumber - 1] || `Advanced ${topic} Techniques`;
  }

  generateStepDescription(topic, _stepNumber) {
    return `This step involves understanding the key aspects of ${topic} and how to apply them effectively. Pay special attention to the details here, as they make all the difference.`;
  }

  generateProTip(_topic) {
    const tips = [
      `Pro tip: Start small and scale gradually`,
      `Remember: Consistency is more important than perfection`,
      `Quick tip: Document everything as you go`,
      `Expert advice: Focus on one aspect at a time`,
      `Insider secret: This works best when combined with regular practice`
    ];
    
    return tips[Math.floor(Math.random() * tips.length)];
  }

  async generateDemonstration(_strategy) {
    return {
      type: 'demonstration',
      title: 'Live Demo',
      content: [
        `Now let me show you exactly how this works.`,
        `[Screen recording or visual demonstration]`,
        `As you can see, the process is straightforward once you understand the basics.`,
        `The key is to follow the steps exactly as shown.`
      ],
      visuals: ['Screen recording', 'Step-by-step graphics'],
      duration: 120
    };
  }

  async generateExplanation(strategy) {
    return {
      type: 'explanation',
      title: 'Deep Dive',
      content: [
        `Let's break down ${strategy.topic} into its core components.`,
        `First, we need to understand the fundamental principles.`,
        `The science behind this is fascinating...`,
        `[Detailed explanation with visuals]`,
        `This is why ${strategy.topic} works so effectively.`
      ],
      visuals: ['Diagrams', 'Infographics', 'Charts'],
      duration: 90
    };
  }

  async generateExamples(strategy) {
    return {
      type: 'examples',
      title: 'Real-World Examples',
      content: [
        `Let's look at some real examples of ${strategy.topic} in action.`,
        `Example 1: [Specific case study]`,
        `Example 2: [Another relevant example]`,
        `Example 3: [Third compelling example]`,
        `These examples show the versatility and power of ${strategy.topic}.`
      ],
      visuals: ['Case study graphics', 'Before/after comparisons'],
      duration: 75
    };
  }

  async generateListItems(strategy) {
    const items = [];
    const numItems = 5 + Math.floor(Math.random() * 6); // 5-10 items
    
    for (let i = 1; i <= numItems; i++) {
      items.push({
        number: numItems - i + 1, // Countdown for engagement
        title: this.generateListItemTitle(strategy.topic, i),
        description: this.generateListItemDescription(strategy.topic),
        impact: this.generateImpactStatement()
      });
    }
    
    return {
      type: 'list_items',
      title: `Top ${numItems} Things About ${strategy.topic}`,
      items,
      duration: items.length * 30
    };
  }

  generateListItemTitle(topic, index) {
    const titles = [
      `The Hidden Power of ${topic}`,
      `Why ${topic} Matters More Than You Think`,
      `The Surprising Truth About ${topic}`,
      `How ${topic} Can Transform Your Approach`,
      `The ${topic} Secret Nobody Talks About`,
      `Mastering ${topic} in Record Time`,
      `The Ultimate ${topic} Hack`,
      `${topic}: The Game Changer`,
      `Breaking Down ${topic} Myths`,
      `The Future of ${topic}`
    ];
    
    return titles[index - 1] || `Advanced ${topic} Technique #${index}`;
  }

  generateListItemDescription(topic) {
    return `This aspect of ${topic} is crucial because it fundamentally changes how we approach the subject. Understanding this will give you a significant advantage.`;
  }

  generateImpactStatement() {
    const impacts = [
      'This alone can save you hours',
      'Game-changing for beginners',
      'Essential for long-term success',
      'Often overlooked but critical',
      'The difference between success and failure'
    ];
    
    return impacts[Math.floor(Math.random() * impacts.length)];
  }

  async generatePros(_strategy) {
    return {
      type: 'pros',
      title: 'The Benefits',
      points: [
        'Easy to get started',
        'Cost-effective solution',
        'Proven results',
        'Scalable approach',
        'Community support'
      ],
      duration: 45
    };
  }

  async generateCons(_strategy) {
    return {
      type: 'cons',
      title: 'Things to Consider',
      points: [
        'Learning curve at the beginning',
        'Requires consistent effort',
        'Results may vary',
        'Some technical knowledge helpful'
      ],
      duration: 30
    };
  }

  async generateComparison(strategy) {
    return {
      type: 'comparison',
      title: 'How It Compares',
      content: `Compared to alternatives, ${strategy.topic} stands out because of its unique approach and proven effectiveness.`,
      comparisonPoints: [
        'More efficient than traditional methods',
        'Better ROI than competitors',
        'Easier to implement',
        'More sustainable long-term'
      ],
      duration: 60
    };
  }

  async generateImplications(strategy) {
    return {
      type: 'implications',
      title: 'What This Means',
      content: [
        `The implications of ${strategy.topic} are far-reaching.`,
        'This will change how we think about the industry.',
        'Early adopters will have a significant advantage.',
        'The potential for growth is enormous.'
      ],
      duration: 45
    };
  }

  generateGenericSection(sectionType, strategy) {
    return {
      type: sectionType,
      title: sectionType.replace(/_/g, ' ').replace(/\b\w/g, l => l.toUpperCase()),
      content: `This section covers important aspects of ${strategy.topic} that you need to know.`,
      duration: 60
    };
  }

  async generateConclusion(_strategy) {
    return {
      type: 'conclusion',
      title: 'Wrapping Up',
      recap: [
        'Put together, those pieces explain why this matters and what to watch for next.'
      ],
      finalThought: 'The most interesting questions here are still open, and that is exactly what makes it worth following.',
      duration: '30 seconds'
    };
  }

  async generateCTA(strategy) {
    return {
      type: 'call_to_action',
      subscribe: "If you found this helpful, make sure to subscribe and hit the notification bell!",
      like: "Give this video a thumbs up if you learned something new.",
      comment: `Let me know in the comments: What's your experience with ${strategy.topic}?`,
      nextVideo: "Check out this related video for more insights.",
      duration: '15 seconds'
    };
  }

  formatFullScript(script) {
    let fullScript = '';
    
    // Title
    fullScript += `TITLE: ${script.title}\n\n`;
    fullScript += '═'.repeat(50) + '\n\n';
    
    // Hook
    fullScript += `[${script.hook.duration}] HOOK\n`;
    fullScript += `${script.hook.text}\n\n`;
    
    // Introduction
    fullScript += `[${script.introduction.duration}] INTRODUCTION\n`;
    fullScript += `${script.introduction.greeting}\n`;
    fullScript += `${script.introduction.topicIntro}\n`;
    fullScript += `${script.introduction.valueProposition}\n`;
    fullScript += `${script.introduction.credibility}\n\n`;
    
    // Main Content
    fullScript += 'MAIN CONTENT\n';
    fullScript += '─'.repeat(30) + '\n\n';
    
    for (const section of script.mainContent.sections) {
      fullScript += `[${this.formatDuration(section.duration)}] ${section.title.toUpperCase()}\n`;
      
      if (Array.isArray(section.content)) {
        section.content.forEach(line => {
          fullScript += `${line}\n`;
        });
      } else if (section.steps) {
        section.steps.forEach(step => {
          fullScript += `\n${step.title}\n`;
          fullScript += `${step.description}\n`;
          fullScript += `💡 ${step.tip}\n`;
        });
      } else if (section.items) {
        section.items.forEach(item => {
          fullScript += `\n#${item.number}: ${item.title}\n`;
          fullScript += `${item.description}\n`;
          fullScript += `Impact: ${item.impact}\n`;
        });
      } else if (section.points) {
        section.points.forEach(point => {
          fullScript += `• ${point}\n`;
        });
      } else {
        fullScript += `${section.content}\n`;
      }
      
      if (section.visuals) {
        fullScript += `\n[VISUALS: ${section.visuals.join(', ')}]\n`;
      }
      
      fullScript += '\n';
    }
    
    // Conclusion
    fullScript += `[${script.conclusion.duration}] CONCLUSION\n`;
    script.conclusion.recap.forEach(line => {
      fullScript += `${line}\n`;
    });
    fullScript += `\n${script.conclusion.finalThought}\n\n`;
    
    // Call to Action
    fullScript += `[${script.callToAction.duration}] CALL TO ACTION\n`;
    fullScript += `${script.callToAction.subscribe}\n`;
    fullScript += `${script.callToAction.like}\n`;
    fullScript += `${script.callToAction.comment}\n`;
    fullScript += `${script.callToAction.nextVideo}\n\n`;
    
    // Metadata
    fullScript += '═'.repeat(50) + '\n';
    fullScript += `ESTIMATED DURATION: ${script.duration}\n`;
    fullScript += `TONE: ${script.tone}\n`;
    fullScript += `PACING: ${script.pacing}\n`;
    fullScript += `KEYWORDS: ${script.keywords.join(', ')}\n`;
    
    return fullScript;
  }

  estimateDuration(mainContent) {
    const totalSeconds = mainContent.sections.reduce((total, section) => {
      return total + (section.duration || 60);
    }, 0);
    
    // Add hook, intro, conclusion, CTA
    const fullDuration = totalSeconds + 5 + 15 + 30 + 15;
    
    return this.formatDuration(fullDuration);
  }

  formatDuration(seconds) {
    const minutes = Math.floor(seconds / 60);
    const remainingSeconds = seconds % 60;
    return `${minutes}:${remainingSeconds.toString().padStart(2, '0')}`;
  }

  calculateSectionsDuration(sections) {
    return sections.reduce((total, section) => total + (section.duration || 60), 0);
  }
}

module.exports = { ScriptWriterAgent };
