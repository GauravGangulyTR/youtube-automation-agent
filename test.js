const { Database } = require('./database/db');
const { Logger } = require('./utils/logger');
const { CredentialManager } = require('./utils/credential-manager');
const { AudienceEngagementService } = require('./utils/audience-engagement-service');
const { DailyAutomation } = require('./schedules/daily-automation');
const chalk = require('chalk');
const path = require('path');
const { ProductionReadinessService } = require('./utils/production-readiness-service');
const { normalizeTags, validateYouTubeMetadata } = require('./utils/youtube-metadata-validator');

// Keep the suite offline: the real news service is never fetched in tests.
process.env.NEWS_FEEDS_ENABLED = 'false';
// ...and never falls back to a real local Ollama install.
if (!process.env.OLLAMA_FALLBACK_MODEL) process.env.OLLAMA_FALLBACK_MODEL = 'off';
// ...and never fetches article/NASA pages during generation tests.
if (!process.env.SOURCE_INGEST_ENABLED) process.env.SOURCE_INGEST_ENABLED = 'false';

class SystemTest {
  constructor() {
    this.logger = new Logger('SystemTest');
    this.testResults = {};
  }

  async runAllTests() {
    console.log(chalk.cyan.bold('\n🧪 YouTube Automation Agent - System Test'));
    console.log(chalk.gray('═'.repeat(60)));
    
    const tests = [
      { name: 'Database Connection', test: () => this.testDatabase() },
      { name: 'Production Persistence', test: () => this.testProductionPersistence() },
      { name: 'Automation Events Table', test: () => this.testAutomationEventsTable() },
      { name: 'Local Activation Metrics', test: () => this.testActivationMetrics() },
      { name: 'Anonymous Telemetry Opt-in', test: () => this.testAnonymousTelemetryOptIn() },
      { name: 'Operator Workflow API', test: () => this.testOperatorWorkflowAPI() },
      { name: 'Autonomous Channel Operator', test: () => this.testAutonomousChannelOperator() },
      { name: 'Closed-loop Channel Learning', test: () => this.testChannelLearningLoop() },
      { name: 'Controlled Growth Experiments Studio', test: () => this.testGrowthExperimentsStudio() },
      { name: 'Outcome and ROI Studio', test: () => this.testOutcomeROIStudio() },
      { name: 'Scene-Aware Retention Studio', test: () => this.testSceneAwareRetentionStudio() },
      { name: 'Production Readiness Gate', test: () => this.testProductionReadinessGate() },
      { name: 'Durable Multi-Provider Video Generation', test: () => this.testVideoProviderLayer() },
      { name: 'Scene Repair Studio', test: () => this.testSceneRepairStudio() },
      { name: 'Narration Reliability and Recovery', test: () => this.testNarrationReliability() },
      { name: 'Shorts Repurposing Studio', test: () => this.testShortsRepurposingStudio() },
      { name: 'Auto Shorts Cliffhangers', test: () => this.testAutoShortsCliffhangers() },
      { name: 'Autopilot Topic Queue and Sources', test: () => this.testAutopilotAndSources() },
      { name: 'Media Cleanup and Content Delete', test: () => this.testMediaCleanup() },
      { name: 'Curiosity Thumbnail Variants', test: () => this.testThumbnailVariants() },
      { name: 'Research and Provenance Desk', test: () => this.testProvenanceDesk() },
      { name: 'DarkzSEO Discoverability Preflight', test: () => this.testDiscoverabilityPreflight() },
      { name: 'Open Issue Regressions', test: () => this.testOpenIssueRegressions() },
      { name: 'Reported Issue Fixes (#63, #65, #66)', test: () => this.testReportedIssueFixes() },
      { name: 'Reported Discussion Fixes (#31, #73, #74)', test: () => this.testReportedDiscussionFixes() },
      { name: 'Resumable Generation Checkpoints', test: () => this.testResumableGenerationCheckpoints() },
      { name: 'API Validation and Security', test: () => this.testAPIValidationAndSecurity() },
      { name: 'Publishing Safety', test: () => this.testPublishingSafety() },
      { name: 'Multi-Provider Credential Validation', test: () => this.testCredentialValidation() },
      { name: 'AI Text Service Token Compatibility', test: () => this.testAITextServiceTokenParams() },
      { name: 'Placeholder Scheduling Guard', test: () => this.testPlaceholderSchedulingGuard() },
      { name: 'FFmpeg Resolution', test: () => this.testFFmpegResolution() },
      { name: 'Gemini Media Provider Selection', test: () => this.testGeminiMediaProvider() },
      { name: 'Slideshow Duration Selection', test: () => this.testSlideshowDurationSelection() },
      { name: 'Slideshow Renderer', test: () => this.testSlideshowRenderer() },
      { name: 'Evergreen Template Topics', test: () => this.testEvergreenTopics() },
      { name: 'Walkthrough Module', test: () => this.testWalkthroughModule() },
      { name: 'Logger System', test: () => this.testLogger() },
      { name: 'Directory Structure', test: () => this.testDirectories() },
      { name: 'Agent Loading', test: () => this.testAgentLoading() },
      { name: 'Configuration Files', test: () => this.testConfiguration() },
      { name: 'Audience Comment Store', test: () => this.testAudienceCommentStore() },
      { name: 'Engagement Insight Store', test: () => this.testEngagementInsightStore() },
      { name: 'Reply Draft Lifecycle Store', test: () => this.testReplyDraftStore() },
      { name: 'YouTube Scope Detection', test: () => this.testYouTubeScopeDetection() },
      { name: 'Audience Comment Sync', test: () => this.testAudienceCommentSync() },
      { name: 'Audience Comment Analysis', test: () => this.testAudienceCommentAnalysis() },
      { name: 'Audience Idea Mining', test: () => this.testAudienceIdeaMining() },
      { name: 'Reply Drafting', test: () => this.testReplyDrafting() },
      { name: 'Reply Approval and Posting', test: () => this.testReplyApprovalAndPosting() },
      { name: 'Engagement AI Provider Wiring', test: () => this.testEngagementAIProviderWiring() },
      { name: 'Engagement Sync Schedule', test: () => this.testEngagementSyncSchedule() },
      { name: 'Growth Experiment Refresh Schedule', test: () => this.testGrowthExperimentRefreshSchedule() },
      { name: 'Kinetic Captions, Ken Burns & Auto-Ducked BGM', test: () => this.testKineticCaptionsAndMotion() },
      { name: 'Stock B-Roll & Channel Recipes', test: () => this.testStockBRollAndRecipes() },
      { name: 'Local LLM (Ollama/LM Studio) & Local TTS', test: () => this.testLocalStackProviders() },
      { name: 'Free Stock Video Pipeline (SAR, NASA, FFmpeg Slideshow, Thumbnail)', test: () => this.testFreeStockVideoPipeline() },
      { name: 'Render Hang Fix, Timeout & Audio Mux', test: () => this.testRenderHangFixAndAudioMux() },
      { name: 'Narration Normalizer, Scene Visuals, Deep Research & Shorts Captions', test: () => this.testVideoQualityFixes() },
      { name: 'Script Substance Gate, Local Writer & Network Hardening', test: () => this.testScriptSubstanceAndNetwork() },
      { name: 'News Feeds, Rate Limits, Grounding & Own-Voice TTS', test: () => this.testNewsAndFreeTierStack() },
      { name: 'URL/GitHub Ingest & Multi-Platform Export Pack', test: () => this.testSourceIngestAndExportPack() },
      { name: 'MCP Server Protocol & Tools', test: () => this.testMCPServer() },
      { name: 'Content Opportunity Radar (Outlier Finder)', test: () => this.testOpportunityRadar() },
      { name: 'Localization & Dubbing Studio', test: () => this.testLocalizationDubbingStudio() },
      { name: 'Feed Simulator, Run Receipts, CLI & Demo Mode', test: () => this.testFeedSimulatorReceiptsAndDemo() }
    ];

    let passed = 0;
    let failed = 0;

    for (const { name, test } of tests) {
      try {
        console.log(chalk.cyan(`\n🔍 Testing ${name}...`));
        await test();
        console.log(chalk.green(`✅ ${name} - PASSED`));
        this.testResults[name] = { status: 'PASSED' };
        passed++;
      } catch (error) {
        console.log(chalk.red(`❌ ${name} - FAILED`));
        console.log(chalk.red(`   Error: ${error.message}`));
        this.testResults[name] = { status: 'FAILED', error: error.message };
        failed++;
      }
    }

    // Display summary
    console.log(chalk.gray('\n' + '═'.repeat(60)));
    console.log(chalk.cyan.bold('📊 Test Summary:'));
    console.log(chalk.green(`✅ Passed: ${passed}`));
    console.log(chalk.red(`❌ Failed: ${failed}`));
    console.log(chalk.cyan(`📝 Total: ${passed + failed}`));

    if (failed === 0) {
      console.log(chalk.green.bold('\n🎉 All tests passed! System is ready to run.'));
      console.log(chalk.cyan('Run: npm start'));
    } else {
      console.log(chalk.yellow.bold('\n⚠️  Some tests failed. Please check the errors above.'));
      console.log(chalk.cyan('Run: npm run setup (to reconfigure)'));
    }

    return failed === 0;
  }

  async testDatabase() {
    const db = new Database();
    await db.initialize();
    
    // Test basic operations
    const stats = await db.getStats();
    if (!stats) throw new Error('Failed to get database stats');
    
    // Test settings
    await db.setSetting('test_key', 'test_value', 'Test setting');
    const value = await db.getSetting('test_key');
    if (value !== 'test_value') throw new Error('Settings read/write failed');
    
    await db.close();
    this.logger.info('Database test completed successfully');
  }

  async testProductionPersistence() {
    const db = new Database();
    await db.initialize();

    const production = {
      id: `prod_test_${Date.now()}`,
      status: 'processing',
      assets: { finalVideo: { path: 'placeholder.mp4' } },
      timeline: { created: new Date().toISOString() },
      scheduledPublishTime: new Date().toISOString(),
      priority: 25,
      estimatedDuration: '1:00'
    };

    const firstId = await db.saveProductionData(production);
    if (firstId !== production.id) {
      throw new Error('saveProductionData did not return the production id');
    }

    const secondId = await db.saveProductionData({
      ...production,
      status: 'ready',
      priority: 90
    });
    if (secondId !== production.id) {
      throw new Error('saveProductionData upsert did not return the production id');
    }

    const saved = await db.getRow('SELECT status, priority FROM productions WHERE id = ?', [production.id]);
    if (!saved || saved.status !== 'ready' || saved.priority !== 90) {
      throw new Error('saveProductionData did not upsert the existing production row');
    }

    await db.executeQuery('DELETE FROM productions WHERE id = ?', [production.id]);
    await db.close();
    this.logger.info('Production persistence test completed successfully');
  }

  async testAutomationEventsTable() {
    const db = new Database();
    await db.initialize();

    await db.executeQuery(
      'INSERT INTO automation_events (event_type, status, data, created_at) VALUES (?, ?, ?, datetime("now"))',
      ['test_event', 'success', JSON.stringify({ ok: true })]
    );

    const row = await db.getRow(
      'SELECT event_type, status, data FROM automation_events WHERE event_type = ? ORDER BY created_at DESC',
      ['test_event']
    );

    if (!row || row.status !== 'success') {
      throw new Error('automation_events row was not persisted');
    }

    await db.executeQuery('DELETE FROM automation_events WHERE event_type = ?', ['test_event']);
    await db.close();
    this.logger.info('Automation events table test completed successfully');
  }

  async testActivationMetrics() {
    const fs = require('fs').promises;
    const { ActivationMetrics } = require('./utils/activation-metrics');
    const db = new Database();
    await db.initialize();
    const id = `activation_test_${Date.now()}`;
    const videoPath = path.join(__dirname, 'temp', `${id}.mp4`);
    const mp4Header = Buffer.from([
      0x00, 0x00, 0x00, 0x18,
      0x66, 0x74, 0x79, 0x70,
      0x69, 0x73, 0x6f, 0x6d
    ]);

    try {
      await fs.mkdir(path.dirname(videoPath), { recursive: true });
      await fs.writeFile(videoPath, mp4Header);
      await db.saveProductionData({
        id,
        status: 'ready',
        assets: { finalVideo: { path: videoPath, simulated: false } },
        timeline: { readyForUpload: new Date().toISOString() },
        scheduledPublishTime: null,
        priority: 1,
        estimatedDuration: '0:01'
      });

      const activation = new ActivationMetrics(db);
      const summary = await activation.getSummary();
      if (!summary.milestones.firstRealVideo.achieved || summary.counts.realVideos < 1) {
        throw new Error('A verified non-simulated MP4 was not counted as activation');
      }

      await fs.writeFile(videoPath, Buffer.from('renamed-but-not-an-mp4'));
      const invalidContainerSummary = await activation.getSummary();
      if (invalidContainerSummary.counts.realVideos >= summary.counts.realVideos) {
        throw new Error('A file with an .mp4 extension but no MP4 signature was counted as activation');
      }

      await fs.writeFile(videoPath, mp4Header);
      await db.updateProductionData({
        id,
        status: 'simulated',
        assets: { finalVideo: { path: videoPath, simulated: true } },
        timeline: {},
        scheduledPublishTime: null,
        priority: 1
      });
      const simulatedSummary = await activation.getSummary();
      if (simulatedSummary.counts.realVideos >= summary.counts.realVideos) {
        throw new Error('A simulated MP4 was incorrectly counted as activation');
      }
    } finally {
      await db.executeQuery('DELETE FROM productions WHERE id = ?', [id]);
      await fs.unlink(videoPath).catch(() => {});
      await db.close();
    }

    this.logger.info('Local activation metrics test completed successfully');
  }

  async testMediaCleanup() {
    const fs = require('fs').promises;
    const os = require('os');
    const { CleanupService } = require('./utils/cleanup-service');
    const db = new Database();
    await db.initialize();
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'cleanup-test-'));
    const stamp = Date.now();
    const rejectedId = `cleanup_rejected_${stamp}`;
    const approvedId = `cleanup_approved_${stamp}`;
    const old = '2020-01-01 00:00:00';
    const file = async (rel, size = 2048) => {
      const full = path.join(root, rel);
      await fs.mkdir(path.dirname(full), { recursive: true });
      await fs.writeFile(full, Buffer.alloc(size));
      return full;
    };
    try {
      const rejectedVideo = await file(`data/videos/${rejectedId}_final.mp4`);
      await file(`data/audio/${rejectedId}_narration.mp3`);
      const rejectedThumb = await file('uploads/thumbnails/thumbnail_final_1.png');
      const approvedVideo = await file(`data/videos/${approvedId}_final.mp4`);
      const approvedThumb = await file('uploads/thumbnails/thumbnail_final_2.png');
      const orphan = await file('data/assets/visual_orphan.png');
      const oldDate = new Date('2020-01-01');
      await fs.utimes(orphan, oldDate, oldDate);

      for (const [id, video, thumb] of [[rejectedId, rejectedVideo, rejectedThumb], [approvedId, approvedVideo, approvedThumb]]) {
        await db.saveProductionData({
          id, status: 'ready',
          assets: { finalVideo: { path: video, simulated: false }, thumbnail: { path: thumb } },
          timeline: {}, scheduledPublishTime: null, priority: 1, estimatedDuration: '0:30'
        });
        await db.executeQuery('UPDATE productions SET created_at = ? WHERE id = ?', [old, id]);
      }
      await db.saveContentReview(rejectedId, { status: 'rejected', editorData: {}, qualityChecks: [], reviewNotes: 'test', reviewedAt: '2020-01-02T00:00:00Z' });
      await db.saveContentReview(approvedId, { status: 'approved', editorData: {}, qualityChecks: [], reviewNotes: 'test', reviewedAt: '2020-01-02T00:00:00Z' });

      const service = new CleanupService(db, { root, logger: this.logger });
      const plan = await service.run({ dryRun: true });
      const planned = new Set(plan.files.map(item => item.path.replace(/\\/g, '/')));
      for (const rel of [`data/videos/${rejectedId}_final.mp4`, `data/audio/${rejectedId}_narration.mp3`, 'uploads/thumbnails/thumbnail_final_1.png']) {
        if (!planned.has(rel)) throw new Error(`Cleanup plan missed rejected file ${rel}`);
      }
      for (const rel of [`data/videos/${approvedId}_final.mp4`, 'uploads/thumbnails/thumbnail_final_2.png']) {
        if (planned.has(rel)) throw new Error(`Cleanup would delete protected file ${rel}`);
      }
      if (!plan.skippedOrphans && !planned.has('data/assets/visual_orphan.png')) throw new Error('Old orphan file was not planned for cleanup');
      if (plan.totalBytes < 3 * 2048) throw new Error('Cleanup did not report bytes to free');
      await fs.access(rejectedVideo);

      let refused = false;
      await service.deleteContent(approvedId).catch(error => { refused = error.status === 409; });
      if (!refused) throw new Error('Deleting approved content should be refused');

      const deleted = await service.deleteContent(rejectedId);
      if (deleted.deletedFiles < 3) throw new Error(`Expected 3 deleted files, got ${deleted.deletedFiles}`);
      if (await fs.access(rejectedVideo).then(() => true, () => false)) throw new Error('Rejected video still on disk');
      if (await db.getProductionBundle(rejectedId)) throw new Error('Deleted content still in the database');
      await fs.access(approvedVideo);
      await fs.access(approvedThumb);
    } finally {
      for (const id of [rejectedId, approvedId]) {
        await db.executeQuery('DELETE FROM content_reviews WHERE production_id = ?', [id]).catch(() => {});
        await db.executeQuery('DELETE FROM productions WHERE id = ?', [id]).catch(() => {});
      }
      await fs.rm(root, { recursive: true, force: true });
      await db.close();
    }
    this.logger.info('Media cleanup test completed successfully');
  }

  async testThumbnailVariants() {
    const fs = require('fs').promises;
    const os = require('os');
    const sharp = require('sharp');
    const { AIVideoGenerator, deriveThumbnailText } = require('./utils/ai-video-generator');
    const derived = deriveThumbnailText('What If You Rode a Near-Light-Speed Train to the Stars?');
    if (derived.split(' ').length > 4 || !derived.endsWith('?') || derived !== derived.toUpperCase()) {
      throw new Error(`Derived thumbnail text is not short curiosity text: ${derived}`);
    }
    const saved = process.env.VISUAL_SOURCE;
    process.env.VISUAL_SOURCE = 'stock';
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'thumb-variants-'));
    let result = null;
    try {
      const photo = path.join(dir, 'nebula.jpg');
      await sharp({ create: { width: 1600, height: 1000, channels: 3, background: { r: 30, g: 40, b: 120 } } }).jpeg().toFile(photo);
      const generator = new AIVideoGenerator({});
      generator.tryStockPhotos = async () => [photo];
      result = await generator.generateThumbnail({
        title: 'What If You Rode a Near-Light-Speed Train to the Stars?',
        thumbnailText: 'TIME STOPS?',
        thumbnailTexts: ['TIME STOPS?', 'YOU NEVER AGE', '1 YEAR = 70?']
      });
      if (result.simulated || result.variants?.length !== 3) throw new Error(`Expected 3 thumbnail variants, got ${result.variants?.length}`);
      if (result.path !== result.variants[0].path || result.text !== 'TIME STOPS?') throw new Error('Variant 1 should be the default thumbnail');
      if (new Set(result.variants.map(variant => variant.style)).size !== 3) throw new Error('Variants should use different layouts');
      for (const variant of result.variants) {
        const meta = await sharp(variant.path).metadata();
        if (meta.width !== 1280 || meta.height !== 720) throw new Error(`Variant is ${meta.width}x${meta.height}, expected 1280x720`);
      }

      // No stock photo at all: the thumbnail must use a real frame from the video, never a plain gradient.
      const grey = path.join(dir, 'grey.jpg');
      await sharp({ create: { width: 320, height: 180, channels: 3, background: { r: 128, g: 128, b: 128 } } }).jpeg().toFile(grey);
      const colourful = path.join(dir, 'colourful.png');
      await sharp(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="320" height="180"><rect width="160" height="180" fill="#ff3300"/><rect x="160" width="160" height="180" fill="#0033ff"/></svg>')).png().toFile(colourful);
      const ranked = await generator.rankThumbnailBackgrounds([grey, colourful]);
      if (ranked[0] !== colourful) throw new Error('A colourful, high-contrast photo should rank above a flat grey one');

      const video = path.join(dir, 'clip.mp4');
      const { runFFmpeg } = require('./utils/ffmpeg');
      await runFFmpeg(['-y', '-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=10:duration=3', '-pix_fmt', 'yuv420p', video]);
      generator.tryStockPhotos = async () => null;
      const fromVideo = await generator.generateThumbnail({ title: 'What If the Sun Vanished?' }, 'ethereal', { videoPath: video });
      for (const variant of fromVideo.variants || []) result.variants.push(variant);
      if (fromVideo.source !== 'stock' || !String(fromVideo.variants?.[0]?.background || '').startsWith('frame_')) {
        throw new Error(`Thumbnail without stock photos should use a video frame, got source=${fromVideo.source}`);
      }
      for (const variant of fromVideo.variants) {
        if (variant.background) await fs.unlink(path.join(__dirname, 'data', 'thumbnails', variant.background)).catch(() => {});
      }
    } finally {
      if (saved === undefined) delete process.env.VISUAL_SOURCE; else process.env.VISUAL_SOURCE = saved;
      for (const variant of result?.variants || []) await fs.unlink(variant.path).catch(() => {});
      await fs.rm(dir, { recursive: true, force: true });
    }
    this.logger.info('Curiosity thumbnail variants test completed successfully');
  }

  async testAnonymousTelemetryOptIn() {
    const { AnonymousTelemetry } = require('./utils/anonymous-telemetry');
    const savedEnabled = process.env.ANONYMOUS_TELEMETRY_ENABLED;
    const savedEndpoint = process.env.ANONYMOUS_TELEMETRY_ENDPOINT;
    const db = new Database();
    await db.initialize();
    try {
      delete process.env.ANONYMOUS_TELEMETRY_ENABLED;
      delete process.env.ANONYMOUS_TELEMETRY_ENDPOINT;
      const telemetry = new AnonymousTelemetry(db, this.logger);
      if (telemetry.configuration().enabled) throw new Error('Anonymous telemetry was enabled without opt-in');

      process.env.ANONYMOUS_TELEMETRY_ENABLED = 'true';
      process.env.ANONYMOUS_TELEMETRY_ENDPOINT = 'http://example.com/events';
      if (telemetry.configuration().enabled) throw new Error('Anonymous telemetry accepted a non-HTTPS endpoint');
    } finally {
      if (savedEnabled === undefined) delete process.env.ANONYMOUS_TELEMETRY_ENABLED;
      else process.env.ANONYMOUS_TELEMETRY_ENABLED = savedEnabled;
      if (savedEndpoint === undefined) delete process.env.ANONYMOUS_TELEMETRY_ENDPOINT;
      else process.env.ANONYMOUS_TELEMETRY_ENDPOINT = savedEndpoint;
      await db.close();
    }
    this.logger.info('Anonymous telemetry opt-in test completed successfully');
  }

  async testOperatorWorkflowAPI() {
    const { YouTubeAutomationAgent } = require('./index');
    const { OperatorService } = require('./utils/operator-service');
    const db = new Database();
    await db.initialize();
    let server;
    let job;
    let learningRecommendation;

    try {
      job = await db.createGenerationJob({ topic: 'Operator workflow test', style: 'explainer', length: 'short' });
      await db.updateGenerationJob(job.id, { status: 'running', stage: 'script', progress: 25 });
      const updated = await db.getGenerationJob(job.id);
      if (updated.stage !== 'script' || updated.progress !== 25) {
        throw new Error('Generation job progress was not persisted');
      }

      const operator = new OperatorService(db);
      operator.notify = async () => null;
      const quality = await operator.runQualityChecks({
        script: { title: 'Test title', fullScript: 'x'.repeat(250) },
        seo: { title: 'Test title', description: 'x'.repeat(80), tags: ['one', 'two', 'three'] },
        assets: { finalVideo: { path: 'placeholder.info', simulated: true } }
      }, { bannedTopics: [] });
      if (quality.passed || !quality.blockingFailures.includes('video')) {
        throw new Error('Quality gate did not block a simulated video');
      }

      const agent = new YouTubeAutomationAgent();
      agent.db = db;
      agent.operator = operator;
      agent.agents = {
        analytics: {
          getRecentAnalytics: async () => ({ totalVideos: 0, averagePerformanceScore: 0, topPerformers: [], insights: [] })
        }
      };
      agent.scheduler = {
        isEnabled: true,
        pauseAutomation: async function() { this.isEnabled = false; },
        resumeAutomation: async function() { this.isEnabled = true; }
      };
      agent.isInitialized = true;
      agent.setupAPI();
      server = await new Promise(resolve => {
        const running = agent.app.listen(0, () => resolve(running));
      });
      const { port } = server.address();
      const response = await fetch(`http://127.0.0.1:${port}/api/dashboard`);
      const dashboard = await response.json();
      if (
        !response.ok ||
        !Array.isArray(dashboard.jobs) ||
        !Array.isArray(dashboard.pipeline) ||
        !Array.isArray(dashboard.operatorRuns) ||
        dashboard.activation?.privacy !== 'local-only'
      ) {
        throw new Error('Operator dashboard API did not return its data contract');
      }
      const unavailableStart = await fetch(`http://127.0.0.1:${port}/api/operator/start`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{}'
      });
      if (unavailableStart.status !== 503) {
        throw new Error('Autonomous operator did not fail closed when its strategy agent was unavailable');
      }

      learningRecommendation = await db.saveLearningRecommendation({
        fingerprint: `operator-api-${Date.now()}`,
        category: 'format',
        title: 'Test evidence-backed recommendation',
        rationale: 'Created only for API contract verification.',
        evidence: { sampleSize: 4 },
        proposedChange: { target: 'future_plans', prefer: 'tutorial' },
        confidence: 'medium'
      });
      const approveLearning = await fetch(
        `http://127.0.0.1:${port}/api/learning/recommendations/${learningRecommendation.id}/approve`,
        { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' }
      );
      const approvedLearning = await approveLearning.json();
      if (!approveLearning.ok || approvedLearning.result?.status !== 'approved') {
        throw new Error('Learning recommendation review API did not persist approval');
      }
    } finally {
      if (server) await new Promise(resolve => server.close(resolve));
      if (job) await db.executeQuery('DELETE FROM generation_jobs WHERE id = ?', [job.id]);
      if (learningRecommendation) await db.executeQuery('DELETE FROM learning_recommendations WHERE id = ?', [learningRecommendation.id]);
      await db.close();
    }

    this.logger.info('Operator workflow API test completed successfully');
  }

  async testAutonomousChannelOperator() {
    const { ContentStrategyAgent } = require('./agents/content-strategy-agent');
    const { AutonomousChannelOperator } = require('./utils/autonomous-channel-operator');
    const db = new Database();
    await db.initialize();
    const previousStrategy = await db.getChannelStrategy();
    let run;
    let recoverableJob;

    try {
      const strategy = await db.saveChannelStrategy({
        objective: 'Teach small teams to automate useful work',
        audience: 'Small business operators',
        valueProposition: 'Practical steps without hype',
        contentPillars: ['AI workflows', 'Automation playbooks'],
        cadencePerWeek: 2,
        videosPerRun: 2,
        defaultFormat: 'tutorial',
        defaultLength: 'short',
        successMetric: 'Returning viewers',
        constraints: 'Do not invent statistics',
        status: 'active'
      });
      if (strategy.contentPillars.length !== 2 || strategy.cadence_per_week !== 2) {
        throw new Error('Channel strategy was not persisted correctly');
      }

      const strategyAgent = new ContentStrategyAgent(db, {});
      strategyAgent.analyzeTrends = async function() {
        this.trendingTopics = [{
          topic: 'practical AI workflows', score: 8, sources: ['trending'],
          evidence: [{
            url: 'https://www.youtube.com/watch?v=research123',
            title: 'Practical AI workflows', publisher: 'Evidence channel', sourceType: 'video'
          }]
        }];
        this.competitorData = [];
      };
      const planned = await strategyAgent.researchAndPlanChannel(strategy);
      if (
        planned.plan.length !== 2 || !planned.research.sources.includes('YouTube most-popular videos') ||
        planned.research.sourceCatalog.length !== 1 || planned.plan[0].sourceUrls.length !== 1
      ) {
        throw new Error('Strategy did not produce an evidence-labeled autonomous plan');
      }

      const receivedInputs = [];
      let resumedJobs = 0;
      const operator = new AutonomousChannelOperator(db, {
        researchAndPlan: async () => planned,
        startGenerationJob: async input => {
          receivedInputs.push(input);
          return { id: `fake-job-${receivedInputs.length}` };
        },
        waitForGenerationJob: async jobId => ({
          id: jobId,
          status: 'completed',
          production_id: `production-${jobId}`,
          details: { reviewStatus: 'needs_review' }
        }),
        resumeGenerationJob: async jobId => {
          resumedJobs++;
          await db.updateGenerationJob(jobId, { status: 'completed', productionId: `production-${jobId}` });
          return db.getGenerationJob(jobId);
        }
      });
      run = await operator.start(strategy);
      await operator.activeRuns.get(run.id);
      const completed = await db.getOperatorRun(run.id);
      if (
        completed.status !== 'waiting_review' ||
        completed.generatedJobs.length !== 2 ||
        receivedInputs.some(input => input.source !== 'autonomous_operator' || !input.strategyContext?.angle) ||
        receivedInputs[0].strategyContext.researchSources.length !== 1
      ) {
        throw new Error('Autonomous operator did not execute the planned workflow');
      }

      recoverableJob = await db.createGenerationJob({ topic: planned.plan[0].topic, source: 'autonomous_operator' });
      await db.updateGenerationJob(recoverableJob.id, { status: 'interrupted', stage: 'script' });
      const interruptedJobs = completed.generatedJobs.map((item, index) => index === 0
        ? { ...item, jobId: recoverableJob.id, status: 'interrupted', reviewStatus: null }
        : item);
      await db.updateOperatorRun(run.id, {
        status: 'interrupted',
        stage: 'producing_1_of_2',
        progress: 40,
        generatedJobs: interruptedJobs,
        error: 'The application restarted before this operator run finished',
        completedAt: new Date().toISOString()
      });
      await operator.resume(run.id, strategy);
      await operator.activeRuns.get(run.id);
      const recoveredRun = await db.getOperatorRun(run.id);
      if (resumedJobs !== 1 || recoveredRun.status !== 'waiting_review' || recoveredRun.generatedJobs[0].status !== 'completed') {
        throw new Error('Autonomous operator did not continue from its saved plan and interrupted job');
      }
    } finally {
      if (run) {
        const stored = await db.getOperatorRun(run.id);
        for (const item of stored?.generatedJobs || []) {
          if (item.ideaId) await db.executeQuery('DELETE FROM content_ideas WHERE id = ?', [item.ideaId]);
        }
        await db.executeQuery('DELETE FROM operator_runs WHERE id = ?', [run.id]);
      }
      if (previousStrategy) {
        await db.saveChannelStrategy({
          objective: previousStrategy.objective,
          audience: previousStrategy.audience,
          valueProposition: previousStrategy.value_proposition,
          contentPillars: previousStrategy.contentPillars,
          cadencePerWeek: previousStrategy.cadence_per_week,
          videosPerRun: previousStrategy.videos_per_run,
          defaultFormat: previousStrategy.default_format,
          defaultLength: previousStrategy.default_length,
          successMetric: previousStrategy.success_metric,
          constraints: previousStrategy.constraints,
          status: previousStrategy.status
        });
      } else {
        await db.executeQuery("DELETE FROM channel_strategies WHERE id = 'default'");
      }
      if (recoverableJob) await db.executeQuery('DELETE FROM generation_jobs WHERE id = ?', [recoverableJob.id]);
      await db.close();
    }

    this.logger.info('Autonomous channel operator test completed successfully');
  }

  async testChannelLearningLoop() {
    const fs = require('fs').promises;
    const os = require('os');
    const { ChannelLearningEngine } = require('./utils/channel-learning-engine');
    const { ContentStrategyAgent } = require('./agents/content-strategy-agent');
    const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'yaa-learning-'));
    const db = new Database();
    db.dbPath = path.join(directory, 'learning.db');
    await db.initialize();

    try {
      const learning = new ChannelLearningEngine(db);
      const report = (videoId, format, performanceScore, ctr, retention, simulated = false) => ({
        videoId,
        videoDetails: {
          title: `${format} automation guide`,
          publishedAt: new Date(Date.now() - 8 * 86400000).toISOString()
        },
        analytics: {
          simulated,
          views: { totalViews: 500, totalImpressions: 5000, averageCTR: ctr },
          watchTime: { averageViewPercentage: retention, averageViewDuration: 240, totalWatchTime: 2000 },
          engagement: { engagementRate: format === 'tutorial' ? 6 : 2 }
        },
        thumbnailMetrics: { impressions: 5000, clickThroughRate: ctr },
        performance: { score: performanceScore, grade: 'B' }
      });
      const context = format => ({
        strategy: { topic: `${format} topic`, contentType: format, requestedLengthKey: 'medium' },
        script: { hook: 'A concise opening that immediately promises a useful and concrete result.' },
        thumbnail: { concept: { composition: 'centered' } }
      });

      await learning.capture(report('learning-tutorial-1', 'tutorial', 88, 7.5, 62), context('tutorial'), '7d');
      await learning.capture(report('learning-tutorial-2', 'tutorial', 84, 7, 58), context('tutorial'), '7d');
      await learning.capture(report('learning-list-1', 'list', 52, 3.5, 39), context('list'), '7d');
      await learning.capture(report('learning-list-2', 'list', 48, 3, 35), context('list'), '7d');
      await learning.capture(report('learning-simulated', 'review', 99, 12, 90, true), context('review'), '7d');

      const summary = await learning.getSummary();
      const recommendation = summary.recommendations.find(item => item.category === 'format');
      if (summary.measuredVideos !== 4 || !recommendation || !/tutorial/.test(recommendation.title)) {
        throw new Error('Learning engine did not derive a real-evidence format recommendation');
      }
      if (summary.recommendations.some(item => /review/.test(item.title))) {
        throw new Error('Simulated analytics influenced a learning recommendation');
      }

      const approved = await db.reviewLearningRecommendation(recommendation.id, 'approved');
      if (approved.status !== 'approved') throw new Error('Learning recommendation approval was not persisted');

      const strategyAgent = new ContentStrategyAgent(db, {});
      strategyAgent.analyzeTrends = async function() {
        this.trendingTopics = [];
        this.competitorData = [];
      };
      const planned = await strategyAgent.researchAndPlanChannel({
        objective: 'Teach useful automation',
        audience: 'Small teams',
        value_proposition: 'Practical guidance',
        contentPillars: ['Automation'],
        videos_per_run: 1,
        default_format: 'tutorial',
        default_length: 'medium'
      });
      if (
        planned.research.approvedLearnings.length !== 1 ||
        !planned.research.sources.includes('Operator-approved channel performance learnings')
      ) {
        throw new Error('Approved learning was not supplied to autonomous planning');
      }

      const due = await learning.getDueMeasurementWindows({
        youtube_id: 'unmeasured-video',
        published_at: new Date(Date.now() - 8 * 86400000).toISOString()
      });
      if (!due.includes('24h') || !due.includes('7d')) {
        throw new Error('24-hour and 7-day learning windows were not scheduled');
      }

      const { YouTubeAutomationAgent } = require('./index');
      const { ThumbnailDesignerAgent } = require('./agents/thumbnail-designer-agent');
      const workflow = new YouTubeAutomationAgent();
      const titleVariants = workflow.buildTitleExperimentVariants('Automate Your Weekly Reporting');
      const selected = workflow.validateEditorData(
        { selectedTitleVariant: 1, selectedThumbnailVariant: 2 },
        { packagingExperiment: { titleVariants, thumbnailVariants: [{}, {}, {}] } }
      );
      if (titleVariants.length !== 3 || selected.selectedTitleVariant !== 1 || selected.selectedThumbnailVariant !== 2) {
        throw new Error('Packaging experiment selections were not validated');
      }

      const thumbnailDesigner = new ThumbnailDesignerAgent(db, {});
      thumbnailDesigner.createThumbnail = async (_concept, suffix) => `base-${suffix}`;
      thumbnailDesigner.addTextOverlay = async (_path, _concept, suffix) => `overlay-${suffix}`;
      thumbnailDesigner.optimizeForYouTube = async (_path, suffix) => `optimized-${suffix}.jpg`;
      const thumbnailVariants = await thumbnailDesigner.generateABVariants({
        primaryText: 'GUIDE',
        colors: { primary: 'blue', secondary: 'white', accent: 'green' },
        composition: 'split'
      });
      if (thumbnailVariants.length !== 3 || thumbnailVariants.some(item => !item.path.endsWith('.jpg'))) {
        throw new Error('Approved packaging learning did not produce complete thumbnail variants');
      }
    } finally {
      await db.close();
      await fs.rm(directory, { recursive: true, force: true });
    }

    this.logger.info('Closed-loop channel learning test completed successfully');
  }

  async testGrowthExperimentsStudio() {
    const fs = require('fs').promises;
    const os = require('os');
    const { GrowthExperimentService } = require('./utils/growth-experiment-service');
    const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'yaa-experiments-'));
    const db = new Database();
    db.dbPath = path.join(directory, 'experiments.db');
    await db.initialize();
    const productionId = 'experiment-production';
    const thumbnails = await Promise.all(['control', 'variant-a', 'variant-b'].map(async name => {
      const file = path.join(directory, `${name}.jpg`);
      await fs.writeFile(file, Buffer.from(`thumbnail-${name}`));
      return file;
    }));

    try {
      await db.saveProductionData({
        id: productionId, status: 'published',
        assets: { thumbnail: { path: thumbnails[0] }, finalVideo: { path: 'fixture.mp4' } },
        timeline: {}, scheduledPublishTime: new Date().toISOString(), priority: 50, estimatedDuration: '8:00'
      });
      await db.saveProductionSnapshot({
        id: productionId,
        strategy: { topic: 'Controlled growth' },
        script: { title: 'Control title' },
        thumbnail: { path: thumbnails[0] },
        seo: { title: 'Control title', description: 'Fixture', tags: [] }
      });
      const sourceLearning = await db.saveLearningRecommendation({
        fingerprint: 'growth-experiment-source', category: 'packaging',
        title: 'Test packaging', rationale: 'CTR trails the channel baseline.',
        evidence: { measuredVideos: 4 }, proposedChange: { experiment: 'title_thumbnail_variant' }, confidence: 'medium'
      });
      await db.reviewLearningRecommendation(sourceLearning.id, 'approved');
      await db.saveContentReview(productionId, {
        status: 'approved',
        editorData: {
          packagingExperiment: {
            sourceRecommendationId: sourceLearning.id,
            hypothesis: 'A clearer promise improves qualified clicks.',
            titleVariants: [
              { label: 'Control', title: 'Control title' },
              { label: 'Clear benefit', title: 'A Clearer Automation Benefit' },
              { label: 'Curiosity', title: 'The Automation Detail You Missed' }
            ],
            thumbnailVariants: [
              { label: 'Control', path: thumbnails[0] },
              { label: 'Clear benefit', path: thumbnails[1] },
              { label: 'Curiosity', path: thumbnails[2] }
            ]
          }
        }
      });
      const schedule = await db.saveScheduleEntry({
        productionId, title: 'Control title', publishTime: new Date(Date.now() - 8 * 86400000).toISOString(),
        status: 'published', priority: 50,
        metadata: { seo: { title: 'Control title', description: 'Fixture', tags: [] }, thumbnail: { path: thumbnails[0] } }
      });
      schedule.status = 'published';
      schedule.youtubeId = 'youtube-experiment-1';
      schedule.youtubeUrl = 'https://www.youtube.com/watch?v=youtube-experiment-1';
      schedule.publishedAt = new Date(Date.now() - 8 * 86400000).toISOString();
      await db.updateScheduleEntry(schedule);

      const cumulative = [
        { impressions: 10000, clicks: 500, views: 700 },
        { impressions: 11000, clicks: 550, views: 770 },
        { impressions: 12000, clicks: 650, views: 860 },
        { impressions: 13000, clicks: 690, views: 920 }
      ];
      let reportIndex = 0;
      const analytics = {
        analyzeVideoPerformance: async () => {
          const point = cumulative[Math.min(reportIndex++, cumulative.length - 1)];
          return {
            analytics: {
              simulated: false,
              views: { totalViews: point.views, totalImpressions: point.impressions, averageCTR: point.clicks / point.impressions * 100 },
              watchTime: { totalWatchTime: point.views * 4, averageViewPercentage: 55 },
              engagement: { engagementRate: 4.5 },
              outcomes: { netSubscribers: Math.floor(point.views / 100), estimatedRevenue: point.views / 100 }
            },
            thumbnailMetrics: { impressions: point.impressions, clickThroughRate: point.clicks / point.impressions * 100 }
          };
        }
      };
      const applied = [];
      const publishing = {
        applyVideoPackaging: async (videoId, packaging) => applied.push({ videoId, ...packaging })
      };
      let clock = Date.now();
      const service = new GrowthExperimentService(db, analytics, publishing, { now: () => new Date(clock) });
      let experiment = await service.create({ productionId, armDurationHours: 24, minImpressions: 100 });
      if (experiment.status !== 'draft' || experiment.arms.length !== 3 || !experiment.arms[0].isControl) {
        throw new Error('Experiment plan did not persist a control and complete variant arms');
      }

      let confirmationBlocked = false;
      try { await service.approve(experiment.id); } catch (error) { confirmationBlocked = error.code === 'EXPERIMENT_CONFIRMATION_REQUIRED'; }
      if (!confirmationBlocked) throw new Error('Experiment approval did not require explicit confirmation');
      experiment = await service.approve(experiment.id, { confirmed: true });
      experiment = await service.start(experiment.id, { confirmed: true });
      if (experiment.status !== 'running' || applied.length !== 1) throw new Error('Approved experiment did not start on its control arm');

      for (let index = 0; index < 3; index++) {
        clock += 24 * 3600000;
        experiment = await service.refresh(experiment.id);
      }
      if (
        experiment.status !== 'awaiting_winner' || !experiment.winningArmId ||
        experiment.arms.find(arm => arm.id === experiment.winningArmId)?.label !== 'Clear benefit' ||
        experiment.result.guardrails.passed !== true || applied.at(-1).title !== 'Control title'
      ) {
        throw new Error('Experiment did not select an evidence-backed winner and restore the control');
      }

      experiment = await service.adoptWinner(experiment.id, { confirmed: true });
      const learned = (await db.listLearningRecommendations({ status: 'approved', limit: 20 }))
        .find(item => item.evidence?.experimentId === experiment.id);
      if (experiment.status !== 'adopted' || !learned || applied.at(-1).title !== 'A Clearer Automation Benefit') {
        throw new Error('Winner adoption did not update packaging and approve the resulting learning');
      }

      const storedSamples = await db.listExperimentSamples(experiment.id);
      if (storedSamples.length < 6 || storedSamples.some(sample => !Number.isFinite(sample.metrics.impressions))) {
        throw new Error('Experiment evidence samples were not durably stored');
      }
    } finally {
      await db.close();
      await fs.rm(directory, { recursive: true, force: true });
    }

    this.logger.info('Controlled Growth Experiments Studio test completed successfully');
  }

  async testOutcomeROIStudio() {
    const fs = require('fs').promises;
    const os = require('os');
    const { ChannelLearningEngine } = require('./utils/channel-learning-engine');
    const { AnalyticsOptimizationAgent } = require('./agents/analytics-optimization-agent');
    const { YouTubeAutomationAgent } = require('./index');
    const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'yaa-outcomes-'));
    const db = new Database();
    db.dbPath = path.join(directory, 'outcomes.db');
    await db.initialize();

    try {
      const validated = new YouTubeAutomationAgent().validateChannelStrategy({
        objective: 'Grow a durable automation audience', audience: 'Small teams',
        contentPillars: ['Automation', 'Tool reviews'], primaryKpi: 'subscribers',
        targetValue: 40, targetWindowDays: 28, monthlyBudget: 100,
        outcomeCurrency: 'USD', status: 'active'
      });
      const strategy = await db.saveChannelStrategy(validated);
      if (strategy.primary_kpi !== 'subscribers' || strategy.target_value !== 40 || strategy.target_window_days !== 28) {
        throw new Error('Structured outcome strategy was not validated and persisted');
      }

      const learning = new ChannelLearningEngine(db);
      const report = (videoId, format, subscribers, revenue) => ({
        videoId,
        videoDetails: { title: `${format} outcome fixture`, publishedAt: new Date(Date.now() - 8 * 86400000).toISOString() },
        analytics: {
          simulated: false,
          views: { totalViews: 1000, totalImpressions: 10000, averageCTR: 5 },
          watchTime: { averageViewPercentage: 45, averageViewDuration: 240, totalWatchTime: 4000 },
          engagement: { engagementRate: 4 },
          outcomes: {
            subscribersAvailable: true, subscribersGained: subscribers + 1, subscribersLost: 1,
            netSubscribers: subscribers, revenueAvailable: true, estimatedRevenue: revenue,
            monetizedPlaybacks: 500, playbackBasedCpm: 8, currency: 'USD'
          }
        },
        thumbnailMetrics: { impressions: 10000, clickThroughRate: 5 },
        performance: { score: 70, grade: 'B' }
      });
      const context = (format, pillar) => ({
        strategy: { topic: `${format} topic`, contentType: format, requestedLengthKey: 'medium', contentPillar: pillar },
        script: { hook: 'A concise, outcome-aligned opening.' },
        thumbnail: { concept: { composition: 'centered' } },
        productionCost: { amount: 2, currency: 'USD', complete: true, providers: ['fixture-video'] }
      });
      await learning.capture(report('outcome-tutorial-1', 'tutorial', 12, 5), context('tutorial', 'Automation'), '7d');
      await learning.capture(report('outcome-tutorial-2', 'tutorial', 10, 5), context('tutorial', 'Automation'), '7d');
      await learning.capture(report('outcome-list-1', 'list', 2, 5), context('list', 'Tool reviews'), '7d');
      await learning.capture(report('outcome-list-2', 'list', 1, 5), context('list', 'Tool reviews'), '7d');

      const summary = await learning.getSummary();
      const recommendation = summary.recommendations.find(item => item.category === 'outcome_alignment');
      if (
        summary.outcome.goal.id !== 'subscribers' || summary.outcome.observed !== 25 ||
        summary.outcome.progressPercent !== 62.5 || summary.outcome.economics.roi !== 150 ||
        !recommendation || recommendation.status !== 'pending' || recommendation.proposedChange.autoApply !== false
      ) {
        throw new Error('Outcome evidence did not produce the expected goal scorecard and approval-gated recommendation');
      }

      const analytics = new AnalyticsOptimizationAgent(db, { getYouTubeAuth: () => ({}) });
      analytics.youtubeAnalytics = {
        reports: {
          query: async ({ metrics }) => {
            if (metrics.includes('estimatedRevenue')) throw new Error('not monetized');
            return { data: { rows: [[7, 2]] } };
          }
        }
      };
      const outcomes = await analytics.getOutcomeAnalytics('outcome-video', '2026-08-01', '2026-08-07');
      if (!outcomes.subscribersAvailable || outcomes.netSubscribers !== 5 || outcomes.revenueAvailable || outcomes.estimatedRevenue !== null) {
        throw new Error('Unavailable monetization evidence was converted into a false zero');
      }
    } finally {
      await db.close();
      await fs.rm(directory, { recursive: true, force: true });
    }

    this.logger.info('Outcome and ROI Studio test completed successfully');
  }

  async testSceneAwareRetentionStudio() {
    const fs = require('fs').promises;
    const os = require('os');
    const { ChannelLearningEngine } = require('./utils/channel-learning-engine');
    const { AnalyticsOptimizationAgent } = require('./agents/analytics-optimization-agent');
    const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'yaa-retention-'));
    const db = new Database();
    db.dbPath = path.join(directory, 'retention.db');
    await db.initialize();

    try {
      const learning = new ChannelLearningEngine(db);
      const points = Array.from({ length: 100 }, (_, index) => {
        const elapsedRatio = (index + 1) / 100;
        let audienceWatchRatio;
        let relativeRetentionPerformance;
        if (elapsedRatio <= 0.17) {
          audienceWatchRatio = 1 - elapsedRatio * 0.4;
          relativeRetentionPerformance = 0.64;
        } else if (elapsedRatio <= 0.5) {
          audienceWatchRatio = 0.93 - ((elapsedRatio - 0.17) / 0.33) * 0.48;
          relativeRetentionPerformance = 0.31;
        } else {
          audienceWatchRatio = 0.45 - (elapsedRatio - 0.5) * 0.08;
          relativeRetentionPerformance = 0.7;
        }
        return {
          elapsedRatio,
          audienceWatchRatio,
          relativeRetentionPerformance,
          startedWatching: index === 0 ? 800 : 0,
          stoppedWatching: elapsedRatio > 0.17 && elapsedRatio <= 0.5 ? 5 : 1,
          totalSegmentImpressions: 800
        };
      });
      const context = {
        productionId: 'retention-production',
        contentFormat: 'long_form',
        title: 'Scene retention fixture',
        publishedAt: new Date(Date.now() - 8 * 86400000).toISOString(),
        retentionDuration: 90,
        retentionScenes: [
          { id: 'scene-hook', position: 0, label: 'Hook', duration: 15 },
          { id: 'scene-intro', position: 1, label: 'Introduction', duration: 30 },
          { id: 'scene-demo', position: 2, label: 'Demonstration', duration: 45 }
        ]
      };
      const snapshot = await learning.captureRetention({
        available: true,
        simulated: false,
        videoId: 'retention-video-1',
        title: context.title,
        publishedAt: context.publishedAt,
        durationSeconds: 90,
        points
      }, context, '7d', { views: 800, impressions: 12000 });

      if (
        !snapshot || snapshot.points.length !== 100 || snapshot.sceneMetrics.length !== 3 ||
        snapshot.summary.primaryDropoff?.id !== 'scene-intro' || snapshot.confidence !== 'high'
      ) {
        throw new Error('The real retention curve was not mapped to the expected scene evidence');
      }
      const recommendation = (await db.listLearningRecommendations({ limit: 20 }))
        .find(item => item.category === 'scene_retention');
      if (!recommendation || recommendation.status !== 'pending' || recommendation.proposedChange.autoEditPublishedContent !== false) {
        throw new Error('Scene retention learning bypassed pending review or published-content safety');
      }
      const approvedBeforeReview = await db.listLearningRecommendations({ status: 'approved', limit: 20 });
      if (approvedBeforeReview.some(item => item.id === recommendation.id)) {
        throw new Error('Pending scene retention learning entered autonomous planning');
      }
      await db.reviewLearningRecommendation(recommendation.id, 'approved');
      const approvedAfterReview = await db.listLearningRecommendations({ status: 'approved', limit: 20 });
      if (!approvedAfterReview.some(item => item.id === recommendation.id)) {
        throw new Error('Approved scene retention learning was not made available to planning');
      }

      const skipped = await learning.captureRetention({
        available: true,
        simulated: true,
        videoId: 'retention-simulated',
        durationSeconds: 90,
        points
      }, context, '7d', { views: 1000 });
      if (skipped !== null || (await db.listRetentionSnapshots({ limit: 10 })).length !== 1) {
        throw new Error('Simulated retention evidence was persisted');
      }

      const clipped = db.buildRetentionSceneContext(context.retentionScenes, {
        startSeconds: 10,
        duration: 35,
        sourceSceneIds: ['scene-hook', 'scene-intro']
      });
      if (clipped.length !== 2 || clipped[0].duration !== 5 || clipped[1].duration !== 30) {
        throw new Error('Shorts retention context did not clip the source scene timeline correctly');
      }

      const analytics = new AnalyticsOptimizationAgent(db, { getYouTubeAuth: () => ({}) });
      analytics.youtubeAnalytics = {
        reports: {
          query: async () => ({
            data: {
              columnHeaders: [
                'elapsedVideoTimeRatio', 'audienceWatchRatio', 'relativeRetentionPerformance',
                'startedWatching', 'stoppedWatching', 'totalSegmentImpressions'
              ].map(name => ({ name })),
              rows: [[0.01, 0.99, 0.7, 10, 1, 10]]
            }
          })
        }
      };
      const apiCurve = await analytics.getAudienceRetention('fixture-video', null, 'PT2M30S');
      if (!apiCurve.available || apiCurve.durationSeconds !== 150 || apiCurve.points[0].audienceWatchRatio !== 0.99) {
        throw new Error('YouTube audience retention response was not normalized correctly');
      }
    } finally {
      await db.close();
      await fs.rm(directory, { recursive: true, force: true });
    }

    this.logger.info('Scene-Aware Retention Studio test completed successfully');
  }

  async testProductionReadinessGate() {
    const fs = require('fs').promises;
    const os = require('os');
    let savedRun = null;
    const db = {
      generateId: () => 'readiness_test',
      saveReadinessRun: async run => {
        savedRun = {
          ...run,
          started_at: run.startedAt,
          completed_at: run.completedAt
        };
        return savedRun;
      },
      getLatestReadinessRun: async () => savedRun
    };
    const passingProbe = label => async () => ({ message: `${label} verified` });
    const service = new ProductionReadinessService(db, { credentials: {} }, {
      probes: {
        text: passingProbe('Text'),
        image: passingProbe('Image'),
        videoProvider: passingProbe('Video provider'),
        narration: passingProbe('Narration'),
        videoAssembly: passingProbe('Video'),
        youtube: passingProbe('YouTube'),
        metadata: passingProbe('Metadata')
      }
    });
    const passed = await service.run({ includePaidMedia: true });
    if (passed.status !== 'passed' || passed.checks.length !== 7 || !savedRun) {
      throw new Error('A successful readiness run was not persisted correctly');
    }
    await service.assertReady('Test automation');

    const failingService = new ProductionReadinessService(db, { credentials: {} }, {
      probes: {
        text: passingProbe('Text'),
        image: passingProbe('Image'),
        videoProvider: passingProbe('Video provider'),
        narration: passingProbe('Narration'),
        videoAssembly: passingProbe('Video'),
        youtube: async () => { throw new Error('token rejected sk-secret-value'); },
        metadata: passingProbe('Metadata')
      }
    });
    const failed = await failingService.run();
    if (failed.status !== 'failed' || failed.blockingFailures[0] !== 'youtube_access') {
      throw new Error('A blocking readiness probe did not fail closed');
    }
    if (failed.checks.find(check => check.id === 'youtube_access').message.includes('sk-secret-value')) {
      throw new Error('Readiness diagnostics did not redact a provider-shaped secret');
    }
    let blocked = false;
    try {
      await failingService.assertReady('Test publishing');
    } catch (error) {
      blocked = error.status === 409;
    }
    if (!blocked) throw new Error('Failed readiness did not block protected automation');

    const tags = normalizeTags(['#Automation', 'automation', 'bad"tag', 'x'.repeat(140)]);
    const metadata = validateYouTubeMetadata({
      title: 'A valid title',
      description: 'A valid upload description.',
      tags,
      metadata: { category: 22, language: 'en' }
    });
    if (!metadata.valid || tags[0] !== 'Automation' || tags.includes('automation') || tags.some(tag => tag.includes('"') || tag.length > 100)) {
      throw new Error('YouTube metadata normalization is unsafe or invalid');
    }

    const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'yaa-readiness-db-'));
    const persistenceDb = new Database();
    persistenceDb.dbPath = path.join(directory, 'readiness.db');
    try {
      await persistenceDb.initialize();
      await persistenceDb.saveReadinessRun(passed);
      const persisted = await persistenceDb.getLatestReadinessRun();
      if (persisted?.id !== passed.id || persisted.checks.length !== 7 || persisted.summary.passed !== 7) {
        throw new Error('Readiness evidence did not round-trip through SQLite');
      }
    } finally {
      await persistenceDb.close();
      await fs.rm(directory, { recursive: true, force: true });
    }
    this.logger.info('Production readiness gate test completed successfully');
  }

  async testVideoProviderLayer() {
    const fs = require('fs').promises;
    const os = require('os');
    const { runFFmpeg, checkFFmpeg } = require('./utils/ffmpeg');
    const { MediaGenerationService } = require('./utils/media-generation-service');
    const {
      VideoProvider, VideoProviderRegistry, SeedanceProvider, MiniMaxH3Provider,
      GoogleOmniProvider, KlingProvider, WanProvider
    } = require('./utils/video-providers');
    const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'yaa-media-provider-'));
    const db = new Database();
    db.dbPath = path.join(directory, 'media.db');
    await db.initialize();
    const job = await db.createGenerationJob({ topic: 'Provider durability test' });
    const source = path.join(directory, 'source.mp4');
    let createCalls = 0;
    let pollCalls = 0;

    try {
      if (!(await checkFFmpeg())) {
        this.logger.warn('Skipping provider MP4 durability assertion because FFmpeg is unavailable');
        return;
      }
      await runFFmpeg(['-y', '-f', 'lavfi', '-i', 'color=c=red:s=320x180:d=1', '-c:v', 'mpeg4', source]);
      const fake = new VideoProvider('seedance', {
        model: 'bytedance/seedance-2.5',
        capabilities: { minDuration: 4, maxDuration: 30, cancellation: true }
      });
      fake.isAvailable = () => true;
      fake.createTask = async () => {
        createCalls++;
        return { externalTaskId: 'prediction-1', status: 'queued' };
      };
      fake.getTask = async id => {
        pollCalls++;
        return { externalTaskId: id, status: 'succeeded', outputUrl: 'fake://video' };
      };
      fake.downloadResult = async (_task, outputPath) => {
        await fs.copyFile(source, outputPath);
        return outputPath;
      };
      const registry = new VideoProviderRegistry({}, { providers: { seedance: fake } });
      const service = new MediaGenerationService(db, {}, { registry, pollIntervalMs: 10, sleep: async () => {} });
      const output = path.join(directory, 'output.mp4');
      const input = {
        jobId: job.id,
        productionId: 'prod-provider-test',
        scene: { index: 0 },
        provider: fake,
        outputPath: output,
        request: { prompt: 'A red frame', duration: 4, resolution: '720p', aspectRatio: '16:9' }
      };
      const first = await service.generateClip(input);
      const second = await service.generateClip(input);
      const tasks = await db.listMediaGenerationTasks(job.id);
      if (createCalls !== 1 || pollCalls !== 1 || !second.reused || tasks.length !== 1) {
        throw new Error('A completed provider task was duplicated instead of being reused');
      }
      if (first.task.external_task_id !== 'prediction-1' || tasks[0].model !== 'bytedance/seedance-2.5') {
        throw new Error('Provider task identity and model evidence did not persist');
      }
      const providers = registry.list();
      for (const id of ['seedance', 'minimax_h3', 'google_omni', 'kling', 'wan', 'slideshow']) {
        if (!providers.find(provider => provider.id === id)) throw new Error(`Missing video provider: ${id}`);
      }
      const shortOnly = new VideoProvider('wan', { model: 'wan-test', capabilities: { minDuration: 2, maxDuration: 15, firstFrame: true } });
      shortOnly.isAvailable = () => true;
      const routed = new VideoProviderRegistry({}, { providers: { seedance: fake, wan: shortOnly } });
      if (routed.select('auto', ['wan', 'seedance'], { duration: 20 }).id !== 'seedance') {
        throw new Error('Automatic video routing ignored the requested duration capability');
      }
      if (routed.select('auto', ['seedance', 'wan'], { duration: 8, generateAudio: true }).id !== 'slideshow') {
        throw new Error('Automatic video routing selected a provider without requested native audio support');
      }
      const listedJob = (await db.listGenerationJobs(10)).find(item => item.id === job.id);
      if (listedJob?.mediaTasks?.length !== 1 || listedJob.mediaTasks[0].external_task_id !== 'prediction-1') {
        throw new Error('Generation job history did not expose its durable provider task');
      }

      let seedanceSubmission;
      const seedance = new SeedanceProvider({}, { client: { predictions: {
        create: async submission => {
          seedanceSubmission = submission;
          return { id: 'seedance-task', status: 'starting' };
        }
      } } });
      const seedanceTask = await seedance.createTask({ prompt: 'Seedance scene', duration: 30, aspectRatio: '16:9' });
      if (seedanceTask.externalTaskId !== 'seedance-task' || seedanceSubmission.model !== 'bytedance/seedance-2.5' || seedanceSubmission.input.duration !== 30) {
        throw new Error('Seedance adapter did not submit the expected Replicate task');
      }
      const fileOutput = seedance.normalizeTask({ id: 'file-output', status: 'succeeded', output: { url: () => new URL('https://example.com/video.mp4') } });
      if (fileOutput.outputUrl !== 'https://example.com/video.mp4') throw new Error('Seedance FileOutput was not normalized');

      let minimaxBody;
      const minimax = new MiniMaxH3Provider({}, { apiKey: 'test', http: {
        post: async (_url, body) => { minimaxBody = body; return { data: { task_id: 'h3-task' } }; }
      } });
      const minimaxTask = await minimax.createTask({ prompt: 'H3 scene', duration: 15, resolution: '2K', aspectRatio: '9:16' });
      if (minimaxTask.externalTaskId !== 'h3-task' || minimaxBody.model !== 'MiniMax-H3' || minimaxBody.content[0].type !== 'text') {
        throw new Error('MiniMax H3 adapter did not submit the expected multimodal task');
      }

      let googleName;
      const google = new GoogleOmniProvider({}, { client: {
        interactions: { create: async () => ({ id: 'omni-task', output_video: { uri: 'https://generativelanguage.googleapis.com/v1beta/files/omni-file:download?alt=media' } }) },
        files: { get: async ({ name }) => { googleName = name; return { state: { name: 'ACTIVE' } }; } }
      } });
      const googleTask = await google.createTask({ prompt: 'Omni scene', aspectRatio: '16:9' });
      await google.getTask(googleTask.externalTaskId);
      if (googleTask.status !== 'queued' || googleName !== 'files/omni-file') throw new Error('Gemini Omni URI task was not normalized for polling');

      let klingBody;
      const kling = new KlingProvider({}, { accessKey: 'access', secretKey: 'secret', http: {
        post: async (_url, body) => { klingBody = body; return { data: { data: { task_id: 'kling-task' } } }; }
      } });
      const klingTask = await kling.createTask({ prompt: 'Kling scene', duration: 8, aspectRatio: '16:9' });
      if (klingTask.externalTaskId !== 'kling-task' || klingBody.model_name !== 'kling-v4-0' || klingBody.sound !== 'off') {
        throw new Error('Kling adapter did not submit the expected task');
      }

      let wanBody;
      const wan = new WanProvider({}, { apiKey: 'test', http: {
        post: async (_url, body) => { wanBody = body; return { data: { output: { task_id: 'wan-task' } } }; }
      } });
      const wanTask = await wan.createTask({ prompt: 'Wan scene', duration: 10, resolution: '720p', aspectRatio: '16:9' });
      if (wanTask.externalTaskId !== 'wan-task' || wanBody.model !== 'wan3.0-video' || wanBody.parameters.resolution !== '720P') {
        throw new Error('Wan adapter did not submit the expected Wan 3.0 model payload');
      }

      let legacyWanBody;
      const legacyWan = new WanProvider({}, { apiKey: 'test', model: 'wan2.7-t2v-2026-06-12', http: {
        post: async (_url, body) => { legacyWanBody = body; return { data: { output: { task_id: 'wan-legacy' } } }; }
      } });
      await legacyWan.createTask({ prompt: 'Legacy Wan scene', duration: 10, resolution: '720p', aspectRatio: '16:9' });
      if (legacyWanBody.model !== 'wan2.7-t2v-2026-06-12') {
        throw new Error('Wan adapter did not preserve legacy wan2.7 model override routing');
      }
    } finally {
      await db.close();
      await fs.rm(directory, { recursive: true, force: true });
    }
    this.logger.info('Durable multi-provider video generation test completed successfully');
  }

  async testSceneRepairStudio() {
    const fs = require('fs').promises;
    const os = require('os');
    const sharp = require('sharp');
    const { SceneRepairService, buildInitialSceneManifest } = require('./utils/scene-repair-service');
    const { OperatorService } = require('./utils/operator-service');
    const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'yaa-scene-repair-'));
    const db = new Database();
    db.dbPath = path.join(directory, 'scenes.db');
    await db.initialize();

    try {
      const imagePath = path.join(directory, 'scene.png');
      const oldVideoPath = path.join(directory, 'old.mp4');
      const originalAudioPath = path.join(directory, 'original.mp3');
      await sharp({ create: { width: 320, height: 180, channels: 3, background: '#203a5f' } }).png().toFile(imagePath);
      await fs.writeFile(oldVideoPath, Buffer.from('previous final video'));
      await fs.writeFile(originalAudioPath, Buffer.from('previous narration'));
      const production = {
        id: `prod_scene_${Date.now()}`,
        status: 'ready',
        script: {
          title: 'Repair one scene',
          fullScript: 'A complete factual-review-safe script for testing selective scene repair without replacing the entire production.',
          hook: { text: 'Fix one weak moment without starting over.' },
          introduction: { greeting: 'Hello.', topicIntro: 'Scene repair matters.', valueProposition: 'Save time and credits.' },
          mainContent: { sections: [
            { title: 'Selective repair', content: 'Keep the scenes that work and replace only the scene that does not.' },
            { title: 'Examples', content: ['Example 1: [Specific case study]', 'A real example without template markers.'] }
          ] },
          conclusion: { recap: ['Preserve good work.'], finalThought: 'Review the repaired timeline.' },
          callToAction: {
            type: 'call_to_action', duration: '15 seconds', subscribe: 'Subscribe.', like: 'Like.',
            comment: 'Comment.', nextVideo: 'Watch the next video.'
          }
        },
        seo: { title: 'Repair one scene', description: 'A detailed description of selective scene repair for video production workflows.', tags: ['video', 'repair', 'workflow'] },
        strategy: { topic: 'Selective scene repair' },
        assets: {
          video: { visualAssets: [imagePath] },
          audio: { path: originalAudioPath, status: 'ready', simulated: false, provider: 'fixture-tts', model: 'fixture-voice' },
          thumbnail: { path: imagePath },
          finalVideo: { path: oldVideoPath, simulated: false, duration: '1:00', provider: { actualProvider: 'slideshow' } }
        },
        timeline: { readyForUpload: new Date().toISOString() },
        scheduledPublishTime: new Date(Date.now() + 86400000).toISOString(),
        priority: 50,
        estimatedDuration: '1:00'
      };
      await db.saveProductionData(production);
      await db.saveProductionSnapshot(production);
      await db.saveContentReview(production.id, { status: 'needs_review', editorData: {}, qualityChecks: [] });
      await db.saveContentProvenance(production.id, {
        sources: [], claims: [], containsSyntheticMedia: false, status: 'not_required',
        summary: { sourceCount: 0, verifiedSources: 0, claimCount: 0, resolvedClaims: 0, highRiskClaims: 0, unresolvedClaims: 0 }
      });
      await db.saveChannelProfile({ channelName: 'Test channel', visualStyle: 'animated' });

      const manifest = buildInitialSceneManifest(production, { actualProvider: 'slideshow', model: 'local-ffmpeg' });
      if (manifest.length < 3 || manifest.some(scene => scene.assetPath !== imagePath)) {
        throw new Error('Initial scene manifest did not preserve the script structure and visual assets');
      }
      const examplesScene = manifest.find(scene => scene.label === 'Examples');
      const ctaScene = manifest.find(scene => scene.label === 'Call to action');
      if (/\[[^\]]*\]/.test(examplesScene?.scriptText || '') || examplesScene?.scriptText !== 'A real example without template markers.') {
        throw new Error('Template placeholders leaked into scene narration');
      }
      if (ctaScene?.scriptText !== 'Subscribe. Like. Comment. Watch the next video.') {
        throw new Error('Call-to-action metadata leaked into spoken narration');
      }
      await db.replaceProductionScenes(production.id, manifest);
      for (const scene of await db.listProductionScenes(production.id)) {
        await db.updateProductionScene(production.id, scene.id, {
          audioPath: originalAudioPath, narrationStatus: 'current',
          narrationProvider: 'fixture-tts', narrationModel: 'fixture-voice'
        });
      }
      const roundTrip = await db.listProductionScenes(production.id);
      if (roundTrip.length !== manifest.length || roundTrip[0].scriptText !== manifest[0].scriptText) {
        throw new Error('Scene manifest did not round-trip through SQLite');
      }

      const fakeProvider = {
        id: 'seedance', model: 'seedance-test',
        normalizeRequest: request => ({ ...request, duration: Math.min(4, Number(request.duration || 4)) })
      };
      let useSlideshow = false;
      let regeneratedVisualStyle = null;
      const fakeGenerator = {
        mediaGeneration: {
          settings: async () => ({ provider: 'seedance', order: ['seedance'], clipDuration: 4, resolution: '720p', aspectRatio: '16:9' }),
          registry: { select: () => useSlideshow ? { id: 'slideshow' } : fakeProvider, get: () => fakeProvider },
          generateClip: async ({ outputPath }) => {
            await fs.mkdir(path.dirname(outputPath), { recursive: true });
            await fs.writeFile(outputPath, Buffer.from('generated scene video'));
            return { outputPath, task: { model: fakeProvider.model, external_task_id: 'scene-task-1' } };
          },
          isValidVideo: async () => true
        },
        generateVisualAssets: async (_prompt, style) => { regeneratedVisualStyle = style; return [imagePath]; },
        async generateTTSAudio(_text, outputPath) {
          await fs.writeFile(outputPath, Buffer.from('scene narration'));
          this.lastNarrationResult = {
            status: 'ready', path: outputPath, provider: 'fixture-tts', model: 'fixture-voice-v2',
            externalTaskId: 'narration-task-1', generatedAt: new Date().toISOString(),
            cost: { provider: 'fixture-tts', amount: null, invoiceRequired: true }
          };
          return outputPath;
        },
        isUsableAudioFile: async filePath => Boolean(filePath && await fs.stat(filePath).then(stat => stat.size > 0).catch(() => false)),
        renderMediaTimeline: async (_segments, outputPath) => { await fs.writeFile(outputPath, Buffer.from('rebuilt visual timeline')); return outputPath; },
        addAudioToVideo: async (videoPath, _audioPath, outputPath) => { await fs.copyFile(videoPath, outputPath); return outputPath; }
      };
      const service = new SceneRepairService(db, fakeGenerator, { dataRoot: directory, logger: this.logger });
      service.rebuildNarration = async () => originalAudioPath;
      const first = roundTrip[0];
      const edited = await service.updateScene(production.id, first.id, {
        scriptText: `${first.scriptText} Updated narration.`, prompt: `${first.prompt} Brighter composition.`, factualChange: false
      });
      if (edited.status !== 'visual_stale' || edited.narrationStatus !== 'stale' || edited.revision !== first.revision + 1) {
        throw new Error('Scene edits did not invalidate only the scene rebuild and narration state');
      }

      const quality = await new OperatorService(db).runQualityChecks({ ...(await db.getProductionBundle(production.id)), scenes: await db.listProductionScenes(production.id) }, {});
      if (quality.passed || !quality.blockingFailures.includes('scene_integrity')) {
        throw new Error('Approval quality checks did not block an unrepaired scene');
      }
      const estimate = await service.regenerationEstimate(production.id, first.id);
      if (!estimate.paid || estimate.provider !== 'seedance') throw new Error('Paid scene estimate did not expose provider billing risk');
      let paidBlocked = false;
      try {
        await service.regenerate(production.id, first.id, { regenerateNarration: true });
      } catch (error) {
        paidBlocked = error.code === 'PAID_CONFIRMATION_REQUIRED';
      }
      if (!paidBlocked) throw new Error('Paid scene regeneration started without explicit confirmation');
      const regenerated = await service.regenerate(production.id, first.id, { confirmPaid: true, regenerateNarration: true });
      if (
        regenerated.scene.status !== 'needs_rebuild' || regenerated.scene.externalTaskId !== 'scene-task-1' ||
        regenerated.scene.narrationStatus !== 'current' || regenerated.scene.narrationProvider !== 'fixture-tts' ||
        regenerated.scene.narrationTaskId !== 'narration-task-1'
      ) {
        throw new Error('Confirmed selective regeneration did not persist visual and narration evidence');
      }
      useSlideshow = true;
      await service.regenerate(production.id, roundTrip[1].id);
      if (regeneratedVisualStyle !== 'animated') {
        throw new Error('Scene regeneration ignored the configured channel visual style');
      }

      const second = roundTrip[1];
      const replacement = await sharp({ create: { width: 320, height: 180, channels: 3, background: '#ad3d45' } }).png().toBuffer();
      let rightsBlocked = false;
      try {
        await service.replaceAsset(production.id, second.id, { buffer: replacement, contentType: 'image/png', filename: 'replacement.png' });
      } catch (error) {
        rightsBlocked = error.code === 'RIGHTS_CONFIRMATION_REQUIRED';
      }
      if (!rightsBlocked) throw new Error('Uploaded scene asset bypassed rights confirmation');
      const replaced = await service.replaceAsset(production.id, second.id, {
        buffer: replacement, contentType: 'image/png', filename: 'replacement.png', rightsConfirmed: true
      });
      if (replaced.assetOrigin !== 'uploaded' || !replaced.rightsConfirmed || replaced.status !== 'needs_rebuild') {
        throw new Error('Replacement asset evidence did not persist');
      }

      const ordered = await service.reorder(production.id, (await db.listProductionScenes(production.id)).map(scene => scene.id).reverse());
      if (ordered[0].id === first.id) throw new Error('Scene timeline order did not persist');
      const rebuilt = await service.rebuild(production.id);
      const finalBundle = await db.getProductionBundle(production.id);
      if (!rebuilt.finalVideo || finalBundle.assets.finalVideo.previousPath !== oldVideoPath || finalBundle.scenes.some(scene => scene.status !== 'ready')) {
        throw new Error('Scene rebuild did not preserve the prior video and finalize every scene');
      }
      const revisions = await db.listProductionSceneRevisions(production.id);
      for (const action of ['edit', 'regenerate', 'replace_asset', 'reorder', 'rebuild']) {
        if (!revisions.some(revision => revision.action === action)) throw new Error(`Scene revision history is missing ${action}`);
      }

      const locked = await service.updateScene(production.id, ordered[0].id, { locked: true });
      let lockBlocked = false;
      try {
        await service.updateScene(production.id, locked.id, { prompt: 'Unauthorized locked edit' });
      } catch (error) {
        lockBlocked = error.status === 409;
      }
      if (!lockBlocked) throw new Error('Locked scene accepted an edit');
    } finally {
      await db.close();
      await fs.rm(directory, { recursive: true, force: true });
    }
    this.logger.info('Scene Repair Studio test completed successfully');
  }

  async testNarrationReliability() {
    const fs = require('fs').promises;
    const os = require('os');
    const { SceneRepairService } = require('./utils/scene-repair-service');
    const { OperatorService } = require('./utils/operator-service');
    const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'yaa-narration-'));
    const db = new Database();
    db.dbPath = path.join(directory, 'narration.db');
    await db.initialize();

    try {
      const productionId = 'prod-narration-recovery';
      const visualPath = path.join(directory, 'scene.png');
      const videoPath = path.join(directory, 'video.mp4');
      await fs.writeFile(visualPath, Buffer.from('visual'));
      await fs.writeFile(videoPath, Buffer.from('video'));
      const production = {
        id: productionId, status: 'ready',
        strategy: { topic: 'Narration recovery' },
        script: {
          title: 'Narration recovery',
          fullScript: 'A complete script that demonstrates reliable narration recovery and explicit operator controls.'.repeat(4)
        },
        seo: {
          title: 'Narration recovery',
          description: 'A detailed explanation of reliable narration recovery for production workflows.',
          tags: ['narration', 'recovery', 'workflow']
        },
        assets: {
          audio: { path: path.join(directory, 'missing.mp3.info'), status: 'unavailable', simulated: true, error: 'Provider quota exhausted' },
          finalVideo: { path: videoPath, simulated: false }, thumbnail: { path: visualPath }
        },
        timeline: {}, priority: 50, scheduledPublishTime: new Date(Date.now() + 86400000).toISOString()
      };
      await db.saveProductionData(production);
      await db.saveProductionSnapshot(production);
      await db.replaceProductionScenes(productionId, [{
        id: 'scene-narration-1', label: 'Opening', scriptText: 'This narration must be recovered.',
        prompt: 'Opening visual', duration: 8, assetType: 'image', assetOrigin: 'generated', assetPath: visualPath,
        status: 'ready', narrationStatus: 'unavailable', narrationError: 'Provider quota exhausted', rightsConfirmed: true
      }]);

      const blockedQuality = await new OperatorService(db).runQualityChecks({
        ...production, scenes: await db.listProductionScenes(productionId)
      }, {});
      if (blockedQuality.passed || !blockedQuality.blockingFailures.includes('narration')) {
        throw new Error('Missing narration did not block production quality');
      }

      let failProvider = true;
      const generator = {
        async generateTTSAudio(_text, outputPath) {
          if (failProvider) {
            this.lastNarrationResult = {
              status: 'failed', provider: 'openai', model: 'gpt-4o-mini-tts',
              generatedAt: new Date().toISOString(), error: 'Provider quota exhausted',
              cost: { provider: 'openai', amount: null, invoiceRequired: true }
            };
            throw new Error('Provider quota exhausted');
          }
          await fs.writeFile(outputPath, Buffer.from('recovered narration'));
          this.lastNarrationResult = {
            status: 'ready', path: outputPath, provider: 'openai', model: 'gpt-4o-mini-tts',
            externalTaskId: 'tts-task-1', generatedAt: new Date().toISOString(),
            cost: { provider: 'openai', amount: null, invoiceRequired: true }
          };
          return outputPath;
        },
        isUsableAudioFile: async filePath => Boolean(filePath && await fs.stat(filePath).then(stat => stat.size > 0).catch(() => false))
      };
      const service = new SceneRepairService(db, generator, {
        dataRoot: directory, logger: this.logger, getMediaDuration: async () => 5.25
      });

      let confirmationBlocked = false;
      try {
        await service.regenerateNarration(productionId, 'scene-narration-1');
      } catch (error) {
        confirmationBlocked = error.code === 'NARRATION_COST_CONFIRMATION_REQUIRED';
      }
      if (!confirmationBlocked) throw new Error('Narration regeneration bypassed the provider-cost confirmation');

      let outagePersisted = false;
      try {
        await service.regenerateNarration(productionId, 'scene-narration-1', { confirmCost: true });
      } catch (_error) {
        const failed = await db.getProductionScene(productionId, 'scene-narration-1');
        outagePersisted = failed.narrationStatus === 'failed' && failed.narrationProvider === 'openai' && /quota/.test(failed.narrationError);
      }
      if (!outagePersisted) throw new Error('Narration provider failure evidence was not persisted');

      failProvider = false;
      const recovered = await service.regenerateNarration(productionId, 'scene-narration-1', { confirmCost: true });
      if (
        recovered.narrationStatus !== 'current' || recovered.narrationProvider !== 'openai' ||
        recovered.narrationModel !== 'gpt-4o-mini-tts' || recovered.narrationTaskId !== 'tts-task-1' ||
        recovered.status !== 'needs_rebuild' || recovered.duration !== 5.75
      ) {
        throw new Error('Narration-only recovery did not preserve provider evidence and rebuild state');
      }

      let weakSilenceBlocked = false;
      try {
        await service.setSilenceOverride(productionId, { enabled: true, confirmed: true, reason: 'silent' });
      } catch (error) {
        weakSilenceBlocked = /at least 10/.test(error.message);
      }
      if (!weakSilenceBlocked) throw new Error('Intentional silence was accepted without a meaningful reason');

      await service.setSilenceOverride(productionId, {
        enabled: true, confirmed: true, reason: 'This visual demonstration intentionally uses captions only.'
      });
      const silenceBundle = await db.getProductionBundle(productionId);
      const silenceQuality = await new OperatorService(db).runQualityChecks(silenceBundle, {});
      const narrationCheck = silenceQuality.checks.find(check => check.id === 'narration');
      if (!narrationCheck?.passed || silenceBundle.scenes[0].narrationStatus !== 'intentional_silence') {
        throw new Error('Confirmed intentional silence did not satisfy the narration evidence gate');
      }

      const revisions = await db.listProductionSceneRevisions(productionId);
      for (const action of ['regenerate_narration', 'confirm_intentional_silence']) {
        if (!revisions.some(revision => revision.action === action)) throw new Error(`Narration history is missing ${action}`);
      }
    } finally {
      await db.close();
      await fs.rm(directory, { recursive: true, force: true });
    }
    this.logger.info('Narration reliability and recovery test completed successfully');
  }

  async testShortsRepurposingStudio() {
    const fs = require('fs').promises;
    const os = require('os');
    const { runFFmpeg } = require('./utils/ffmpeg');
    const { ShortsRepurposingService } = require('./utils/shorts-repurposing-service');
    const { PublishingSchedulingAgent } = require('./agents/publishing-scheduling-agent');
    const { ChannelLearningEngine } = require('./utils/channel-learning-engine');
    const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'yaa-shorts-'));
    const db = new Database();
    db.dbPath = path.join(directory, 'shorts.db');
    await db.initialize();

    try {
      const productionId = 'prod-shorts-studio';
      const sourceVideo = path.join(directory, 'source.mp4');
      const audioPath = path.join(directory, 'narration.m4a');
      const thumbnailPath = path.join(directory, 'thumbnail.jpg');
      await runFFmpeg([
        '-y', '-f', 'lavfi', '-i', 'color=c=#203a5f:s=640x360:r=24:d=4',
        '-f', 'lavfi', '-i', 'sine=frequency=440:duration=4',
        '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', sourceVideo
      ]);
      await fs.writeFile(audioPath, Buffer.from('narration evidence'));
      await fs.writeFile(thumbnailPath, Buffer.from('thumbnail evidence'));
      const production = {
        id: productionId, status: 'scheduled',
        strategy: { topic: 'Repurpose one production', contentType: 'tutorial' },
        script: { title: 'Repurpose one production', fullScript: 'A complete source script for producing several useful vertical excerpts from one approved production.'.repeat(4) },
        seo: {
          title: 'Repurpose one production',
          description: 'A detailed source description for a safe and efficient vertical repurposing workflow.',
          tags: ['repurposing', 'shorts', 'workflow']
        },
        assets: {
          finalVideo: { path: sourceVideo, simulated: false, duration: 4 },
          audio: { path: audioPath, status: 'ready', simulated: false, provider: 'fixture-tts' },
          thumbnail: { path: thumbnailPath }
        },
        timeline: {}, priority: 50,
        scheduledPublishTime: new Date(Date.now() + 86400000).toISOString()
      };
      await db.saveProductionData(production);
      await db.saveProductionSnapshot(production);
      await db.saveContentReview(productionId, {
        status: 'approved', editorData: { factChecked: true, rightsConfirmed: true },
        qualityChecks: [], reviewedAt: new Date().toISOString()
      });
      await db.saveContentProvenance(productionId, {
        sources: [], claims: [], containsSyntheticMedia: true, status: 'not_required',
        summary: { sourceCount: 0, verifiedSources: 0, claimCount: 0, resolvedClaims: 0, highRiskClaims: 0, unresolvedClaims: 0 }
      });
      await db.replaceProductionScenes(productionId, [
        { id: 'short-source-1', label: 'Hook', scriptText: 'One strong idea can reach more than one audience.', prompt: 'Opening', duration: 1.4, assetType: 'video', assetPath: sourceVideo, audioPath, status: 'ready', narrationStatus: 'current', rightsConfirmed: true },
        { id: 'short-source-2', label: 'Method', scriptText: 'Use the approved scene evidence to build a vertical excerpt.', prompt: 'Method', duration: 1.3, assetType: 'video', assetPath: sourceVideo, audioPath, status: 'ready', narrationStatus: 'current', rightsConfirmed: true },
        { id: 'short-source-3', label: 'Result', scriptText: 'Render locally and review every Short before it reaches the schedule.', prompt: 'Result', duration: 1.3, assetType: 'video', assetPath: sourceVideo, audioPath, status: 'ready', narrationStatus: 'current', rightsConfirmed: true }
      ]);

      const publishing = new PublishingSchedulingAgent(db, {});
      const service = new ShortsRepurposingService(db, publishing, {
        dataRoot: path.join(directory, 'shorts'), width: 360, height: 640, logger: this.logger
      });
      const proposed = await service.propose(productionId, { count: 3 });
      if (proposed.length !== 3 || proposed.some(clip => !clip.sourceSceneIds.length || clip.status !== 'proposed')) {
        throw new Error('Short drafts did not preserve source-scene identity');
      }
      const edited = await service.update(productionId, proposed[0].id, {
        title: 'One approved video, three vertical moments', layout: 'blur',
        tags: ['Shorts', 'repurposing', 'workflow']
      });
      if (edited.title.length > 100 || edited.layout !== 'blur') throw new Error('Short draft edits did not persist');
      const rendered = await service.render(productionId, edited.id);
      if (rendered.status !== 'rendered' || !rendered.outputPath || !rendered.captionsPath) {
        throw new Error('Local vertical rendering did not persist its MP4 and captions');
      }
      await runFFmpeg(['-v', 'error', '-i', rendered.outputPath, '-f', 'null', '-']);

      let approvalBlocked = false;
      try {
        await service.approve(productionId, rendered.id, {});
      } catch (error) {
        approvalBlocked = error.code === 'SHORT_APPROVAL_REQUIRED';
      }
      if (!approvalBlocked) throw new Error('Short scheduling bypassed explicit approval confirmation');
      const scheduled = await service.approve(productionId, rendered.id, {
        confirmed: true, publishTime: new Date(Date.now() + 172800000).toISOString(), privacyStatus: 'private'
      });
      const schedule = await db.getLatestScheduleEntry(rendered.id);
      if (
        scheduled.status !== 'scheduled' || !schedule || schedule.metadata.contentType !== 'short' ||
        schedule.metadata.sourceProductionId !== productionId || schedule.metadata.containsSyntheticMedia !== true
      ) {
        throw new Error('Approved Short did not inherit evidence into an independent schedule entry');
      }
      schedule.status = 'published';
      schedule.youtubeId = 'youtube-short-1';
      schedule.youtubeUrl = 'https://www.youtube.com/shorts/youtube-short-1';
      schedule.publishedAt = new Date().toISOString();
      await db.updateScheduleEntry(schedule);
      await publishing.syncShortStatus(schedule, 'published');
      const published = await db.getShortClip(rendered.id);
      const context = await db.getPublishedContentContext('youtube-short-1');
      const attributes = new ChannelLearningEngine(db).extractAttributes({ videoDetails: { title: published.title } }, context);
      if (published.status !== 'published' || context.contentFormat !== 'short' || attributes.surface !== 'shorts' || attributes.format !== 'shorts') {
        throw new Error('Published Short did not remain separate in analytics learning context');
      }
    } finally {
      await db.close();
      await fs.rm(directory, { recursive: true, force: true });
    }
    this.logger.info('Shorts Repurposing Studio test completed successfully');
  }

  async testAutopilotAndSources() {
    const assert = require('assert');
    const fs = require('fs').promises;
    const os = require('os');
    const { AutopilotService, sanitizeConfig, scoreCandidate, defaultConfig } = require('./utils/autopilot-service');
    const { nasaReferencesFor, enrichResearchSources, appendSourcesSection, SOURCES_MARKER } = require('./utils/source-references');

    // Source references: NASA pages only for space topics; full text ingested; description gets real links.
    const refs = nasaReferencesFor('What If You Fell Into a Black Hole?');
    assert.strictEqual(refs[0].url, 'https://science.nasa.gov/universe/black-holes/');
    assert.deepStrictEqual(nasaReferencesFor('Best budget laptops for students'), []);
    const enriched = await enrichResearchSources(
      [{ url: 'https://example.com/a', title: 'A' }, { url: 'https://example.com/b' }, { url: 'https://example.com/c' }],
      { ingest: async url => { if (url.endsWith('/b')) throw new Error('blocked'); return { title: 'T', summary: 'Sum', keyPoints: ['k1'], excerpt: 'Full article text '.repeat(10) }; }, maxFetch: 2 }
    );
    assert.ok(enriched[0].excerpt.includes('Full article text'), 'article text was not ingested');
    assert.strictEqual(enriched[1].excerpt, undefined, 'failed ingest should keep source as-is');
    assert.strictEqual(enriched[2].excerpt, undefined, 'maxFetch was not respected');
    const described = appendSourcesSection('Great video.', [...refs, { url: 'javascript:alert(1)' }, refs[0]]);
    assert.ok(described.includes(SOURCES_MARKER) && described.includes('science.nasa.gov/universe/black-holes/'));
    assert.ok(!described.includes('javascript:'), 'unsafe URL leaked into description');
    assert.strictEqual(appendSourcesSection(described, refs).split(SOURCES_MARKER).length, 2, 'sources section duplicated');

    // Config: OFF by default, validated, Mon/Wed/Sat 19:00 cadence.
    const defaults = defaultConfig();
    assert.strictEqual(defaults.enabled, false);
    assert.deepStrictEqual(defaults.days, ['mon', 'wed', 'sat']);
    assert.strictEqual(defaults.longPerWeek, 3);
    assert.throws(() => sanitizeConfig({ time: '25:00' }));
    assert.strictEqual(sanitizeConfig({ requireVideoApproval: false }).requireVideoApproval, true);
    const spaceScore = scoreCandidate({ topic: 'What if a black hole hit Earth?', source: 'news', freshness: 90 }, defaults).total;
    const offScore = scoreCandidate({ topic: 'Quarterly bank earnings report', source: 'news', freshness: 90 }, defaults).total;
    assert.ok(spaceScore > offScore + 20, `niche scoring too weak (${spaceScore} vs ${offScore})`);

    const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'yaa-autopilot-'));
    const db = new Database();
    db.dbPath = path.join(directory, 'autopilot.db');
    await db.initialize();
    try {
      let now = new Date(2026, 0, 6, 20, 0); // Tuesday 20:00
      const started = [];
      const jobs = {};
      const service = new AutopilotService({
        db,
        now: () => now,
        newsFeeds: { getCandidates: async () => ({ candidates: [
          { topic: 'NASA telescope spots strange black hole jet', summary: 'A galaxy far away.', url: 'https://example.com/jet', freshness: 90, coverageCount: 2, sources: [] },
          { topic: 'NASA telescope spots strange black hole jets', url: 'https://example.com/jet2', freshness: 80 },
          { topic: 'Bank earnings beat expectations', url: 'https://example.com/bank', freshness: 95 }
        ] }) },
        fetchImpl: null,
        startJob: async input => { started.push(input); const id = `job-${started.length}`; jobs[id] = { id, status: 'running' }; return { id }; },
        getJob: async id => jobs[id]
      });
      assert.strictEqual((await service.tick()).skipped, 'disabled', 'tick ran while Autopilot was OFF');
      assert.strictEqual(started.length, 0);

      const found = await service.discover();
      const topics = await service.listTopics();
      assert.ok(topics.some(topic => /black hole jet/i.test(topic.topic)), 'space news topic missing');
      assert.ok(!topics.some(topic => /bank/i.test(topic.topic)), 'off-niche news was queued');
      assert.ok(found.duplicates >= 1, 'near-duplicate headline was not deduped');
      assert.ok(topics.every(topic => topic.status === 'proposed'), 'topics must wait for approval');

      await service.saveConfig({ enabled: true });
      const reloaded = new AutopilotService({ db, now: () => now, startJob: async () => ({}) });
      assert.strictEqual((await reloaded.getConfig()).enabled, true, 'master switch did not persist');

      const jet = topics.find(topic => /black hole jet/i.test(topic.topic));
      await service.setTopicStatus(jet.id, 'approved');
      assert.strictEqual((await service.tick()).skipped, 'no slot due', 'Tuesday is not a publish day');
      now = new Date(2026, 0, 7, 18, 0); // Wednesday before 19:00
      assert.strictEqual((await service.tick()).skipped, 'no slot due');
      now = new Date(2026, 0, 7, 19, 30);
      const result = await service.tick();
      assert.ok(result.started, `approved topic was not started: ${JSON.stringify(result)}`);
      assert.strictEqual(started[0].source, 'autopilot');
      assert.strictEqual(started[0].strategyContext.sourceUrl, 'https://example.com/jet', 'news URL not passed for ingest');
      assert.strictEqual((await service.tick()).skipped, 'no slot due', 'second run on same day exceeded maxDailyRuns');
      jobs['job-1'] = { id: 'job-1', status: 'completed', productionId: 'prod-x' };
      await service.refreshJobs();
      const done = (await service.listTopics()).find(topic => topic.id === jet.id);
      assert.strictEqual(done.status, 'done');
      assert.strictEqual(done.productionId, 'prod-x');
    } finally {
      await db.close?.();
      await fs.rm(directory, { recursive: true, force: true }).catch(() => {});
    }
  }

  async testAutoShortsCliffhangers() {
    const assert = require('assert');
    const fs = require('fs').promises;
    const os = require('os');
    const { runFFmpeg, hasAudioStream, getMediaDuration } = require('./utils/ffmpeg');
    const { ShortsRepurposingService, buildSentenceTimeline, selectCliffhangerWindows, shortTitle } = require('./utils/shorts-repurposing-service');
    const { PublishingSchedulingAgent } = require('./agents/publishing-scheduling-agent');

    // Window picking: 2–3 non-overlapping 30–55 s cuts that open on curious lines.
    const sentences = [];
    for (let i = 0; i < 40; i++) {
      sentences.push({ text: i % 7 === 0 ? `What if you rode a train at ${i}0% of light speed?` : `Plain statement number ${i} about the journey.`, start: i * 4, duration: 4 });
    }
    const windows = selectCliffhangerWindows(sentences, 3);
    if (windows.length !== 3) throw new Error(`Expected 3 Short windows, got ${windows.length}`);
    windows.forEach((window, index) => {
      if (window.duration < 30 || window.duration > 55) throw new Error(`Short window ${index} is ${window.duration}s`);
      if (index && window.startSeconds < windows[index - 1].startSeconds + windows[index - 1].duration) throw new Error('Short windows overlap');
    });
    if (!windows.some(window => /What if/.test(window.hook))) throw new Error('Cliffhanger windows ignored the hook lines');
    const title = shortTitle('What if the Sun vanished right now?');
    if (!title.endsWith('(Full video ↑)') || title.length > 100) throw new Error(`Short title is wrong: ${title}`);
    const timeline = buildSentenceTimeline({ script: { hook: 'Imagine this. It is wild.', mainContent: { sections: [{ content: 'First part here. Second part here.' }] } } }, 20);
    if (timeline.length !== 4 || Math.abs(timeline[3].start + timeline[3].duration - 20) > 0.01) throw new Error('Script timeline did not span the video');

    const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'yaa-autoshorts-'));
    const db = new Database();
    db.dbPath = path.join(directory, 'autoshorts.db');
    await db.initialize();
    try {
      const productionId = 'prod-auto-shorts';
      const sourceVideo = path.join(directory, 'long.mp4');
      const audioPath = path.join(directory, 'narration.m4a');
      await runFFmpeg([
        '-y', '-f', 'lavfi', '-i', 'color=c=#102040:s=640x360:r=24:d=8',
        '-f', 'lavfi', '-i', 'sine=frequency=330:duration=8',
        '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', sourceVideo
      ]);
      await fs.writeFile(audioPath, Buffer.from('narration'));
      const production = {
        id: productionId, status: 'needs_review',
        strategy: { topic: 'Light speed train' },
        script: { title: 'What If You Rode a Near-Light-Speed Train?', hook: 'What if a train could almost reach light speed?', mainContent: { sections: [{ content: 'Time would slow down for you. But something strange happens at the station.' }] } },
        seo: { title: 'Light speed train', description: 'Space what-if.', tags: ['space'] },
        assets: { finalVideo: { path: sourceVideo, simulated: false, duration: 8 }, audio: { path: audioPath, status: 'ready', simulated: false } },
        timeline: {}, priority: 50, scheduledPublishTime: new Date(Date.now() + 86400000).toISOString()
      };
      await db.saveProductionData(production);
      await db.saveProductionSnapshot(production);
      const publishing = new PublishingSchedulingAgent(db, {});
      const service = new ShortsRepurposingService(db, publishing, { dataRoot: path.join(directory, 'shorts'), width: 360, height: 640, logger: this.logger });
      // No scene rows exist (stock/hybrid render) — auto Shorts must still work.
      const clips = await service.autoCreate(productionId, { count: 3 });
      if (!clips.length || clips[0].status !== 'rendered') throw new Error(`Auto Short did not render: ${clips[0]?.error}`);
      if (!/Full video ↑/.test(clips[0].title) || !/#Shorts/.test(clips[0].description)) throw new Error('Auto Short packaging is missing the full-video pointer');
      const probe = await new Promise(resolve => require('child_process').execFile(
        require('./utils/ffmpeg').getFFmpegPath(), ['-hide_banner', '-i', clips[0].outputPath],
        (_error, _stdout, stderr) => resolve((/Video:.*?(\d{2,5})x(\d{2,5})/.exec(stderr) || []).slice(1, 3).join(','))
      ));
      if (probe !== '360,640') throw new Error(`Auto Short is not vertical: ${probe}`);
      if (!await hasAudioStream(clips[0].outputPath)) throw new Error('Auto Short lost the narration audio');
      const duration = await getMediaDuration(clips[0].outputPath);
      if (Math.abs(duration - 10.5) > 0.6) throw new Error(`Auto Short duration ${duration}s should include the 2.5s teaser card`);

      // Publishing waits for the parent video, then links it.
      const shortEntry = { productionId: clips[0].id, metadata: { contentType: 'short', sourceProductionId: productionId, seo: { description: clips[0].description } } };
      await assert.rejects(publishing.linkShortToParent(shortEntry), error => error.code === 'PARENT_NOT_LIVE');
      await db.saveScheduleEntry({ productionId, title: 'Long', publishTime: new Date().toISOString(), status: 'scheduled', priority: 50, metadata: {}, createdAt: new Date().toISOString() });
      const parent = await db.getLatestScheduleEntry(productionId);
      Object.assign(parent, { status: 'published', youtubeId: 'LONG123', youtubeUrl: 'https://www.youtube.com/watch?v=LONG123' });
      await db.updateScheduleEntry(parent);
      await publishing.linkShortToParent(shortEntry);
      if (!shortEntry.metadata.seo.description.includes('https://www.youtube.com/watch?v=LONG123') || /link added when/.test(shortEntry.metadata.seo.description)) {
        throw new Error('Short description was not linked to the live full video');
      }
    } finally {
      await db.close();
      await fs.rm(directory, { recursive: true, force: true });
    }
    this.logger.info('Auto Shorts cliffhanger test completed successfully');
  }

  async testProvenanceDesk() {
    const fs = require('fs').promises;
    const os = require('os');
    const { ProvenanceService } = require('./utils/provenance-service');
    const { OperatorService } = require('./utils/operator-service');
    const { PublishingSchedulingAgent } = require('./agents/publishing-scheduling-agent');
    const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'yaa-provenance-'));
    const db = new Database();
    db.dbPath = path.join(directory, 'provenance.db');
    await db.initialize();
    const productionId = 'prod-provenance-test';
    const videoPath = path.join(directory, 'video.mp4');
    const audioPath = path.join(directory, 'narration.mp3');
    await fs.writeFile(videoPath, Buffer.from('test-video'));
    await fs.writeFile(audioPath, Buffer.from('test-audio'));

    try {
      await db.saveProductionData({
        id: productionId,
        status: 'needs_review',
        assets: { finalVideo: { path: videoPath, simulated: false }, audio: { path: audioPath, status: 'ready', simulated: false, provider: 'fixture-tts' } },
        timeline: {}, scheduledPublishTime: new Date(Date.now() + 86400000).toISOString(),
        priority: 50, estimatedDuration: '1:00'
      });
      const production = {
        id: productionId,
        strategy: {
          topic: 'Evidence-aware automation',
          researchSources: [{
            url: 'https://example.com/research/fact',
            title: 'Official research evidence',
            publisher: 'Example Institute',
            sourceType: 'official'
          }]
        },
        script: {
          title: 'Evidence-aware automation',
          fullScript: 'A sufficiently detailed script with a factual statement that must be reviewed before this production can be approved.'.repeat(3),
          claims: [{
            text: 'The documented workflow reduces repeated manual steps.',
            riskLevel: 'standard',
            sourceUrls: ['https://example.com/research/fact']
          }]
        },
        seo: {
          title: 'Evidence-aware automation',
          description: 'A detailed description of an evidence-aware automation workflow for careful channel operators.',
          tags: ['automation', 'evidence', 'workflow']
        },
        assets: { finalVideo: { path: videoPath, simulated: false }, audio: { path: audioPath, status: 'ready', simulated: false, provider: 'fixture-tts' } }
      };
      await db.saveProductionSnapshot(production);

      const provenanceService = new ProvenanceService(db);
      const initialized = await provenanceService.initialize(productionId, production);
      if (
        initialized.status !== 'blocked' || initialized.sources.length !== 1 ||
        initialized.claims.length !== 1 || initialized.claims[0].sourceIds.length !== 1
      ) {
        throw new Error('Generated research sources and claims were not initialized as unresolved provenance');
      }

      const publishGuard = new PublishingSchedulingAgent(db, {});
      publishGuard.publishQueue = [{ productionId, status: 'scheduled', metadata: {} }];
      let blockedPublishRejected = false;
      try {
        await publishGuard.publishContent(productionId);
      } catch (error) {
        blockedPublishRejected = error.code === 'PROVENANCE_BLOCKED';
      }
      if (!blockedPublishRejected) throw new Error('Publishing did not independently enforce the provenance gate');

      let unverifiedSupportRejected = false;
      try {
        await provenanceService.review(productionId, {
          sources: initialized.sources,
          claims: [{ ...initialized.claims[0], status: 'supported' }]
        });
      } catch (error) {
        unverifiedSupportRejected = /verified source/.test(error.message);
      }
      if (!unverifiedSupportRejected) throw new Error('A claim was supported without reviewer-verified evidence');

      const reviewed = await provenanceService.review(productionId, {
        sources: initialized.sources.map(source => ({ ...source, status: 'verified' })),
        claims: [{ ...initialized.claims[0], status: 'supported' }],
        containsSyntheticMedia: true
      });
      if (reviewed.status !== 'verified' || !reviewed.containsSyntheticMedia || reviewed.summary.unresolvedClaims !== 0) {
        throw new Error('A complete evidence review was not persisted as verified');
      }

      const bundle = await db.getProductionBundle(productionId);
      const quality = await new OperatorService(db).runQualityChecks({ ...production, provenance: bundle.provenance }, {});
      if (!quality.passed || !quality.checks.find(check => check.id === 'provenance' && check.passed)) {
        throw new Error('Verified provenance did not satisfy the production quality gate');
      }

      let uploadRequest;
      const publishing = new PublishingSchedulingAgent(db, {});
      publishing.youtube = {
        videos: { insert: async request => { uploadRequest = request; return { data: { id: 'provenance-video' } }; } }
      };
      await publishing.uploadToYouTube({
        publishTime: new Date(Date.now() + 86400000).toISOString(),
        metadata: {
          seo: production.seo,
          video: { path: videoPath },
          privacyStatus: 'private',
          containsSyntheticMedia: true
        }
      });
      if (uploadRequest?.requestBody?.status?.containsSyntheticMedia !== true) {
        throw new Error('Synthetic-media disclosure was not handed to the YouTube upload request');
      }

      let emptyWaiverRejected = false;
      try {
        new ProvenanceService(db).build({
          sources: reviewed.sources,
          claims: [{ ...reviewed.claims[0], status: 'waived', notes: '' }]
        });
      } catch (error) {
        emptyWaiverRejected = /reviewer note/.test(error.message);
      }
      if (!emptyWaiverRejected) throw new Error('A claim waiver without a reviewer note was accepted');
    } finally {
      await db.close();
      await fs.rm(directory, { recursive: true, force: true });
    }

    this.logger.info('Research and provenance desk test completed successfully');
  }

  async testDiscoverabilityPreflight() {
    const fs = require('fs').promises;
    const os = require('os');
    const { DiscoverabilityService } = require('./utils/discoverability-service');
    const { DarkzSEOAdapter } = require('./utils/discoverability-adapters/darkzseo');
    const { OperatorService } = require('./utils/operator-service');
    const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'yaa-discoverability-'));
    const db = new Database();
    db.dbPath = path.join(directory, 'discoverability.db');
    await db.initialize();
    const productionId = 'prod-discoverability-test';
    const fakeAdapter = {
      audit: async content => ({
        schemaVersion: '1.0',
        engine: { name: 'darkzseo', version: '1.4.0' },
        mode: 'content',
        target: content.id,
        status: 'attention_required',
        summary: {
          severity: { CRITICAL: 0, HIGH: 1, MEDIUM: 0, LOW: 0, INFO: 0 },
          category: { SEO: 0, GEO: 1, AIO: 0, AEO: 0 }
        },
        findings: [{
          ruleId: 'geo.trust_network', category: 'GEO', severity: 'HIGH',
          applicability: ['youtube', 'content'],
          message: 'Trust Network: Long content lacks authority links',
          remediation: 'Add a verified authority source.'
        }]
      })
    };

    try {
      const bundledReport = await new DarkzSEOAdapter({ scriptPath: null }).audit({
        id: 'bundled-audit', platform: 'youtube', brand: 'YouTube Automation Agent', title: 'Best workflow review',
        description: 'A useful comparison.', transcript: 'Detailed content '.repeat(100),
        sections: [{ title: 'What should you choose?', content: 'answer '.repeat(61) }]
      });
      if (
        bundledReport.engine.version !== '1.4.0-bundled' ||
        !bundledReport.findings.some(finding => finding.ruleId === 'aio.comparison_intent') ||
        !bundledReport.findings.some(finding => finding.ruleId === 'aio.direct_answer')
      ) {
        throw new Error('The bundled discoverability audit did not provide the public content contract');
      }
      const configuredPath = process.env.DARKZSEO_PATH;
      delete process.env.DARKZSEO_PATH;
      try {
        if (new DarkzSEOAdapter().scriptPath !== null) {
          throw new Error('DarkzSEO selected an external Python checkout without explicit configuration');
        }
      } finally {
        if (configuredPath === undefined) delete process.env.DARKZSEO_PATH;
        else process.env.DARKZSEO_PATH = configuredPath;
      }
      const brokenExternal = new DarkzSEOAdapter({ scriptPath: 'broken-darkzseo.py' });
      brokenExternal.auditExternal = async () => {
        const error = new Error('No module named darkzseo');
        error.code = 'DARKZSEO_FAILED';
        throw error;
      };
      const fallbackReport = await brokenExternal.audit({
        id: 'external-fallback', platform: 'youtube', title: 'Fallback audit'
      });
      if (fallbackReport.engine.version !== '1.4.0-bundled' || fallbackReport.status === 'unavailable') {
        throw new Error('A broken external DarkzSEO runtime did not fall back to the bundled audit');
      }
      await db.saveProductionData({
        id: productionId, status: 'needs_review', assets: {}, timeline: {},
        scheduledPublishTime: null, priority: 50, estimatedDuration: '1:00'
      });
      const production = {
        id: productionId,
        script: { title: 'YouTube Automation Agent discoverability', fullScript: 'Detailed content '.repeat(200), sections: [] },
        seo: { title: 'YouTube Automation Agent discoverability', description: 'A detailed discoverability review.', chapters: [] },
        provenance: { sources: [] }
      };
      await db.saveProductionSnapshot(production);
      const service = new DiscoverabilityService(db, { adapter: fakeAdapter });
      const first = await service.auditProduction(production, { channel_name: 'YouTube Automation Agent' });
      if (first.engineVersion !== '1.4.0' || first.findings.length !== 1 || first.pendingCount !== 1) {
        throw new Error('The versioned DarkzSEO report was not persisted');
      }

      const quality = await new OperatorService(db).runQualityChecks({ ...production, discoverability: first }, {});
      const discoverabilityCheck = quality.checks.find(check => check.id === 'discoverability');
      if (!discoverabilityCheck || discoverabilityCheck.passed || discoverabilityCheck.blocking) {
        throw new Error('High-priority discoverability guidance was not advisory and visible');
      }

      let shortReasonRejected = false;
      try {
        await service.reviewFinding(first.findings[0].id, { status: 'dismissed', reason: 'no' });
      } catch (error) {
        shortReasonRejected = /at least 5/.test(error.message);
      }
      if (!shortReasonRejected) throw new Error('A false-positive dismissal without reviewer evidence was accepted');

      await service.reviewFinding(first.findings[0].id, { status: 'dismissed', reason: 'The cited source is attached in the approved evidence desk.' });
      const second = await service.auditProduction(production, { channel_name: 'YouTube Automation Agent' });
      if (second.findings[0].reviewStatus !== 'dismissed' || second.pendingCount !== 0) {
        throw new Error('Finding review evidence did not carry forward across matching audits');
      }
      const reviewedQuality = await new OperatorService(db).runQualityChecks({ ...production, discoverability: second }, {});
      if (!reviewedQuality.checks.find(check => check.id === 'discoverability' && check.passed)) {
        throw new Error('A dismissed false positive remained an actionable quality warning');
      }

      const { YouTubeAutomationAgent } = require('./index');
      const apiAgent = new YouTubeAutomationAgent();
      apiAgent.db = db;
      apiAgent.operator = new OperatorService(db);
      apiAgent.discoverability = service;
      apiAgent.setupAPI();
      const server = await new Promise(resolve => {
        const listener = apiAgent.app.listen(0, '127.0.0.1', () => resolve(listener));
      });
      try {
        const address = server.address();
        const apiHeaders = { 'content-type': 'application/json', ...(process.env.API_KEY ? { 'x-api-key': process.env.API_KEY } : {}) };
        const runResponse = await fetch(`http://127.0.0.1:${address.port}/api/content/${productionId}/discoverability/run`, {
          method: 'POST', headers: apiHeaders, body: JSON.stringify({ platform: 'youtube' })
        });
        const runPayload = await runResponse.json();
        if (!runResponse.ok || runPayload.audit?.schemaVersion !== '1.0' || !runPayload.result?.discoverability) {
          throw new Error('Discoverability run API did not return the persisted versioned audit');
        }
        const apiFinding = runPayload.audit.findings[0];
        const reviewResponse = await fetch(`http://127.0.0.1:${address.port}/api/discoverability/findings/${apiFinding.id}`, {
          method: 'PATCH', headers: apiHeaders, body: JSON.stringify({ status: 'accepted' })
        });
        const reviewPayload = await reviewResponse.json();
        if (!reviewResponse.ok || reviewPayload.result?.finding?.reviewStatus !== 'accepted') {
          throw new Error('Discoverability review API did not persist the operator decision');
        }
      } finally {
        await new Promise(resolve => server.close(resolve));
      }

      const unavailableService = new DiscoverabilityService(db, {
        adapter: { audit: async () => { const error = new Error('Python is not installed'); error.code = 'DARKZSEO_UNAVAILABLE'; throw error; } }
      });
      const unavailable = await unavailableService.auditProduction(production, { channel_name: 'YouTube Automation Agent' });
      if (unavailable.status !== 'unavailable' || unavailable.errorCode !== 'DARKZSEO_UNAVAILABLE' || unavailable.findings.length !== 0) {
        throw new Error('An unavailable DarkzSEO runtime was not stored explicitly');
      }
      const unavailableQuality = await new OperatorService(db).runQualityChecks({ ...production, discoverability: unavailable }, {});
      const unavailableCheck = unavailableQuality.checks.find(check => check.id === 'discoverability');
      if (!unavailableCheck || unavailableCheck.passed || unavailableCheck.blocking) {
        throw new Error('DarkzSEO runtime availability did not remain an explicit non-blocking check');
      }
    } finally {
      await db.close();
      await fs.rm(directory, { recursive: true, force: true });
    }

    this.logger.info('DarkzSEO discoverability preflight test completed successfully');
  }

  async testReportedDiscussionFixes() {
    const fs = require('fs').promises;
    const os = require('os');
    const sharp = require('sharp');
    const { AIVideoGenerator } = require('./utils/ai-video-generator');
    const { ProductionManagementAgent } = require('./agents/production-management-agent');
    const { OperatorService } = require('./utils/operator-service');

    // Discussion #73: the slideshow must not print another channel's branding or
    // placeholder copy, and must show generated images instead of washing them out.
    const html = new AIVideoGenerator({}).createSlideshowHTML({
      title: 'Slideshow copy test',
      mainContent: {
        sections: [
          { title: 'First chapter', content: ['Spoken line one.', 'Spoken line two.'] },
          { title: 'Empty chapter', content: [] }
        ]
      }
    }, ['data:image/png;base64,AAAA', 'data:image/png;base64,BBBB']);
    if (/Ethereal Dreamscript|New content daily|coming soon/i.test(html)) {
      throw new Error('The slideshow still renders hard-coded channel text or placeholder copy');
    }
    if (!html.includes('Spoken line one.')) {
      throw new Error('Array section content was not rendered on its chapter slide');
    }
    if (/\.background-image\s*\{[^}]*opacity:\s*0?\.\d/.test(html)) {
      throw new Error('Generated slideshow images are still washed out behind the gradient');
    }

    // Discussion #31: a simulated AI thumbnail must not replace the designer's real
    // image, and a placeholder that remains must not pass the thumbnail check.
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'yaa-thumb-'));
    const createdFiles = [];
    const db = new Database();
    await db.initialize();
    try {
      const designerPath = path.join(dir, 'designer.jpg');
      await sharp({ create: { width: 64, height: 36, channels: 3, background: { r: 20, g: 40, b: 200 } } })
        .jpeg().toFile(designerPath);
      const agent = Object.create(ProductionManagementAgent.prototype);
      agent.logger = this.logger;
      agent.aiVideoGenerator = {
        generateThumbnail: async () => ({
          path: path.join(dir, 'thumbnail_sim.info'), dimensions: { width: 1792, height: 1024 }, fileSize: 1024, simulated: true
        })
      };
      const kept = await agent.processThumbnail({ path: designerPath, dimensions: { width: 1280, height: 720 }, fileSize: 1 }, { title: 'x' });
      createdFiles.push(kept.path);
      const keptImage = await sharp(kept.path).metadata().catch(() => null);
      if (kept.simulated || !keptImage?.width) {
        throw new Error('A simulated AI thumbnail replaced the designer thumbnail');
      }
      const placeholder = await agent.processThumbnail({ path: path.join(dir, 'missing.jpg') }, { title: 'x' });
      createdFiles.push(placeholder.path);
      if (!placeholder.simulated) throw new Error('A placeholder thumbnail was not marked as simulated');

      const quality = await new OperatorService(db).runQualityChecks({
        script: { title: 'Thumbnail check', fullScript: 'x'.repeat(250) },
        seo: { title: 'Thumbnail check', description: 'x'.repeat(80), tags: ['one', 'two', 'three'] },
        assets: { thumbnail: placeholder, finalVideo: { path: 'final.mp4' } }
      }, { bannedTopics: [] });
      const thumbnailCheck = quality.checks.find(check => check.id === 'thumbnail');
      if (!thumbnailCheck || thumbnailCheck.passed) {
        throw new Error('A placeholder thumbnail passed the thumbnail quality check');
      }
    } finally {
      await db.close();
      await fs.rm(dir, { recursive: true, force: true });
      for (const file of createdFiles) await fs.rm(file, { force: true });
    }

    // Discussion #74: sharp 0.33's wasm32 build crashes with @emnapi/runtime >= 1.4
    // (Termux and other platforms without a native binary).
    const [major, minor] = require('sharp/package.json').version.split('.').map(Number);
    if (major === 0 && minor < 34) {
      throw new Error(`sharp ${major}.${minor} cannot load its wasm32 build with current @emnapi/runtime`);
    }
  }

  async testReportedIssueFixes() {
    const fs = require('fs').promises;
    const os = require('os');
    const sharp = require('sharp');
    const { AITextService } = require('./utils/ai-text-service');
    const { AIVideoGenerator, describeImageProviderError } = require('./utils/ai-video-generator');
    const { AnalyticsOptimizationAgent } = require('./agents/analytics-optimization-agent');
    const { CredentialManager } = require('./utils/credential-manager');
    const { YouTubeAutomationAgent } = require('./index');

    const envKeys = ['OPENAI_API_KEY', 'OPENROUTER_API_KEY', 'GEMINI_API_KEY', 'MOONSHOT_API_KEY', 'MIMO_API_KEY', 'GLM_API_KEY', 'HOST', 'API_KEY', 'NODE_ENV'];
    const savedEnv = {};
    for (const key of envKeys) {
      savedEnv[key] = process.env[key];
      delete process.env[key];
    }
    const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'yaa-issue-fixes-'));
    const originalGenerateText = AITextService.prototype.generateText;

    try {
      // #63: a thinking model that spends the whole budget on thoughts is retried
      // once with room for the answer, and the readiness probe budget fits thoughts.
      const gemini = new AITextService({ gemini: { apiKey: 'test-key', model: 'gemini-3.8-flash' } });
      const geminiCalls = [];
      gemini.gemini.models.generateContent = async request => {
        geminiCalls.push(request);
        if (geminiCalls.length === 1) {
          return { text: undefined, candidates: [{ finishReason: 'MAX_TOKENS' }], usageMetadata: { thoughtsTokenCount: 13 } };
        }
        return { text: 'READY', candidates: [{ finishReason: 'STOP' }] };
      };
      const ready = await gemini.generateText('Reply with exactly READY.', { maxTokens: 16, temperature: 0 });
      if (ready !== 'READY' || geminiCalls.length !== 2 || geminiCalls[1].config.maxOutputTokens < 1024) {
        throw new Error('A thinking-model MAX_TOKENS response was not retried with a larger output budget');
      }

      geminiCalls.length = 0;
      gemini.gemini.models.generateContent = async request => {
        geminiCalls.push(request);
        return { text: undefined, candidates: [{ finishReason: 'MAX_TOKENS' }], usageMetadata: { thoughtsTokenCount: 900 } };
      };
      let budgetMessage = '';
      try { await gemini.generateText('prompt', { maxTokens: 64 }); } catch (error) { budgetMessage = error.message; }
      if (geminiCalls.length !== 2 || !/output budget/.test(budgetMessage) || /API key/.test(budgetMessage)) {
        throw new Error('An exhausted thinking budget must retry once and then explain the budget, not blame the API key');
      }

      geminiCalls.length = 0;
      gemini.gemini.models.generateContent = async request => {
        geminiCalls.push(request);
        return { text: '', candidates: [{ finishReason: 'SAFETY' }] };
      };
      let safetyMessage = '';
      try { await gemini.generateText('prompt'); } catch (error) { safetyMessage = error.message; }
      if (geminiCalls.length !== 1 || !/blocked the response \(SAFETY\)/.test(safetyMessage)) {
        throw new Error('A blocked Gemini response must not be retried and must report the block reason');
      }

      let probeOptions = null;
      AITextService.prototype.generateText = async function (_prompt, options) {
        probeOptions = options;
        return 'READY';
      };
      const readiness = new ProductionReadinessService({}, { credentials: { gemini: { apiKey: 'test-key' } } });
      await readiness.probeText();
      if (!probeOptions || probeOptions.maxTokens < 256) {
        throw new Error('The readiness text probe budget is too small for thinking models');
      }
      AITextService.prototype.generateText = originalGenerateText;

      // #65: the cause of a failure reaches the console even when NODE_ENV=production.
      const logger = new Logger('IssueFixTest');
      if (logger.withDetail('Visual asset generation failed:', new Error('quota exhausted')) !== 'Visual asset generation failed: quota exhausted') {
        throw new Error('Error details were not appended to the console line');
      }
      if (logger.withDetail('Fallback failed: boom', new Error('boom')) !== 'Fallback failed: boom') {
        throw new Error('An already-interpolated error message was duplicated');
      }
      if (logger.withDetail('Saved', { id: 1 }) !== 'Saved') {
        throw new Error('Structured log metadata must not be appended to the console line');
      }
      process.env.NODE_ENV = 'production';
      const printed = [];
      const originalConsoleLog = console.log;
      console.log = line => printed.push(String(line));
      try {
        logger.error('Thumbnail generation failed:', new Error('limit: 0'));
        logger.warn('Failed to initialize Gemini media service:', 'module missing');
      } finally {
        console.log = originalConsoleLog;
        delete process.env.NODE_ENV;
      }
      if (!printed.some(line => line.includes('Thumbnail generation failed: limit: 0')) || !printed.some(line => line.includes('module missing'))) {
        throw new Error('Production console output hid the failure cause');
      }

      const quotaError = Object.assign(new Error(JSON.stringify({ error: {
        code: 429,
        message: 'Quota exceeded for metric: generate_content_free_tier_requests, limit: 0, model: gemini-3.1-flash-image',
        status: 'RESOURCE_EXHAUSTED'
      } })), { status: 429 });
      const quota = describeImageProviderError('Gemini', 'gemini-3.1-flash-image', quotaError);
      if (!/429 RESOURCE_EXHAUSTED/.test(quota) || !/billing/.test(quota) || /\{"error"/.test(quota)) {
        throw new Error('A Gemini zero-quota error was not translated into a readable billing fix');
      }

      // #65: a failing image provider falls through to the next configured one.
      const generator = new AIVideoGenerator({ openai: { apiKey: 'test-key' }, gemini: { apiKey: 'test-key' } });
      let openAIAttempts = 0;
      generator.openai.images.generate = async () => {
        openAIAttempts++;
        throw Object.assign(new Error('401 Incorrect API key provided'), { status: 401 });
      };
      const image = await sharp({ create: { width: 320, height: 180, channels: 3, background: '#224488' } }).png().toBuffer();
      generator.gemini.models.generateContent = async () => ({
        candidates: [{ content: { parts: [{ inlineData: { mimeType: 'image/png', data: image.toString('base64') } }] } }]
      });
      const imagePath = path.join(directory, 'fallback.png');
      await generator.generateImage('A blue test image', imagePath);
      if (openAIAttempts !== 1 || (await sharp(imagePath).metadata()).width !== 320) {
        throw new Error('A failed OpenAI image request did not fall back to Gemini');
      }
      generator.gemini.models.generateContent = async () => { throw quotaError; };
      let combined = '';
      try { await generator.generateImage('A blue test image', path.join(directory, 'none.png')); } catch (error) { combined = error.message; }
      if (!/OpenAI image generation/.test(combined) || !/Gemini image generation/.test(combined) || !/rejected/.test(combined)) {
        throw new Error('When every image provider fails, each provider failure and fix must be reported');
      }

      // #66: whole-channel statistics come from YouTube, cache briefly, and report a
      // disabled Analytics API with an activation link instead of zeroes.
      const analytics = new AnalyticsOptimizationAgent({}, {});
      let channelCalls = 0;
      analytics.youtube = { channels: { list: async () => {
        channelCalls++;
        return { data: { items: [{ id: 'UC123', snippet: { title: 'Existing Channel' }, statistics: { subscriberCount: '1200', viewCount: '45000', videoCount: '38', hiddenSubscriberCount: false } }] } };
      } } };
      analytics.youtubeAnalytics = { reports: { query: async () => ({ data: {
        columnHeaders: [{ name: 'views' }, { name: 'estimatedMinutesWatched' }, { name: 'subscribersGained' }, { name: 'subscribersLost' }],
        rows: [[3100, 5400, 40, 6]]
      } }) } };
      const snapshot = await analytics.getChannelSnapshot();
      if (!snapshot.available || snapshot.channel.title !== 'Existing Channel' || snapshot.channel.subscribers !== 1200 || snapshot.channel.videos !== 38) {
        throw new Error('Channel snapshot did not report the channel-wide YouTube totals');
      }
      if (!snapshot.recent.available || snapshot.recent.watchHours !== 90 || snapshot.recent.netSubscribers !== 34) {
        throw new Error('Channel snapshot did not report 28-day analytics');
      }
      const day = 24 * 60 * 60 * 1000;
      if ((new Date(snapshot.recent.endDate) - new Date(snapshot.recent.startDate)) / day !== 27) {
        throw new Error('Channel analytics window is not 28 days');
      }
      await analytics.getChannelSnapshot();
      if (channelCalls !== 1) throw new Error('Channel snapshot was not cached between dashboard visits');

      analytics.youtubeAnalytics = { reports: { query: async () => {
        const error = new Error('YouTube Analytics API has not been used in project 42 before or it is disabled. Enable it by visiting https://console.developers.google.com/apis/api/youtubeanalytics.googleapis.com/overview?project=42 then retry.');
        error.response = { data: { error: { code: 403, message: error.message, errors: [{ reason: 'accessNotConfigured' }] } } };
        throw error;
      } } };
      const disabled = await analytics.getChannelSnapshot({ refresh: true });
      if (channelCalls !== 2 || disabled.recent.available || !/not enabled/.test(disabled.recent.reason) ||
        !/youtubeanalytics\.googleapis\.com/.test(disabled.recent.activationUrl || '') || 'views' in disabled.recent) {
        throw new Error('A disabled YouTube Analytics API must be reported with an activation link, not as zero');
      }
      const hidden = new AnalyticsOptimizationAgent({}, {});
      hidden.youtube = { channels: { list: async () => ({ data: { items: [{ id: 'UC9', snippet: {}, statistics: { viewCount: '1', videoCount: '1', hiddenSubscriberCount: true } }] } }) } };
      hidden.youtubeAnalytics = analytics.youtubeAnalytics;
      const hiddenSnapshot = await hidden.getChannelSnapshot();
      if (hiddenSnapshot.channel.subscribers !== null || !hiddenSnapshot.channel.subscribersHidden) {
        throw new Error('Hidden subscriber counts must be unavailable, not zero');
      }
      const disconnected = await new AnalyticsOptimizationAgent({}, {}).getChannelSnapshot();
      if (disconnected.available !== false || !/Connect YouTube/.test(disconnected.reason)) {
        throw new Error('A missing YouTube connection must be explained');
      }

      // #66: the dashboard listens on loopback unless HOST says otherwise.
      const server = new YouTubeAutomationAgent();
      server.initialize = async () => true;
      let listenArgs = null;
      server.app = { listen: (port, host, callback) => { listenArgs = { port, host }; if (callback) callback(); } };
      const quietLog = console.log;
      console.log = () => {};
      try {
        await server.start();
        if (listenArgs?.host !== '127.0.0.1') throw new Error(`Dashboard server bound to ${listenArgs?.host} instead of loopback by default`);
        process.env.HOST = '0.0.0.0';
        await server.start();
        if (listenArgs?.host !== '0.0.0.0') throw new Error('HOST did not override the dashboard bind address');
      } finally {
        console.log = quietLog;
        delete process.env.HOST;
      }

      // #66: credential and token files are owner-only.
      if (process.platform !== 'win32') {
        const credentials = new CredentialManager();
        credentials.tokensPath = path.join(directory, 'tokens.json');
        await fs.writeFile(credentials.tokensPath, '{}', { mode: 0o644 });
        credentials.tokens = { youtube: { refresh_token: 'test' } };
        await credentials.saveTokens();
        const mode = (await fs.stat(credentials.tokensPath)).mode & 0o777;
        if (mode !== 0o600) throw new Error(`Token file mode is ${mode.toString(8)}, expected 600`);
      }
    } finally {
      AITextService.prototype.generateText = originalGenerateText;
      for (const key of envKeys) {
        if (savedEnv[key] === undefined) delete process.env[key];
        else process.env[key] = savedEnv[key];
      }
      await fs.rm(directory, { recursive: true, force: true }).catch(() => {});
    }

    this.logger.info('Reported issue fix tests completed successfully');
  }

  async testOpenIssueRegressions() {
    const { ModernAuth } = require('./modern-auth');
    const { ProductionManagementAgent } = require('./agents/production-management-agent');
    const { YouTubeAutomationAgent } = require('./index');

    const auth = new ModernAuth();
    const fixedRedirect = auth.resolveRedirect({
      youtube: { redirect_uris: ['http://127.0.0.1'] }
    });
    if (fixedRedirect.hostname !== '127.0.0.1' || fixedRedirect.port < 8000 || fixedRedirect.pathname !== '/') {
      throw new Error('OAuth did not use a desktop-app loopback redirect with a local dynamic port');
    }

    const visualStyles = [];
    const productionAgent = Object.create(ProductionManagementAgent.prototype);
    productionAgent.db = { getChannelProfile: async () => ({ visual_style: 'animated' }) };
    productionAgent.logger = this.logger;
    productionAgent.aiVideoGenerator = {
      generateVisualAssets: async (prompt, style) => {
        visualStyles.push({ prompt, style });
        return [`asset-${visualStyles.length}.png`];
      }
    };
    const productionData = {
      script: { title: 'Configured visuals', mainContent: { sections: [{ title: 'Clear demonstration' }] } },
      assets: {}, timeline: {}, estimatedDuration: '1:00'
    };
    await productionAgent.generateVideoContent(productionData);
    if (!visualStyles.length || visualStyles.some(item => item.style !== 'animated' || /ethereal|mystical|dreamscape/i.test(item.prompt))) {
      throw new Error('Initial scene generation mixed hardcoded ethereal cues with the configured visual style');
    }

    const pipeline = new YouTubeAutomationAgent();
    pipeline.db = {
      getChannelProfile: async () => ({}),
      saveProductionData: async data => data.id,
      saveProductionSnapshot: async () => {},
      getSetting: async () => 'true',
      saveContentReview: async () => {},
      updateProductionStatus: async () => {}
    };
    pipeline.provenance = { initialize: async () => ({ sources: [], claims: [], status: 'not_required' }) };
    pipeline.operator = {
      runQualityChecks: async () => ({ passed: true, score: 100, checks: [], blockingFailures: [] }),
      notify: async () => {}
    };
    pipeline.preparePackagingExperiment = async () => null;
    pipeline.agents = {
      strategy: { generateContentStrategy: async () => ({ topic: 'Null context', angle: 'Original angle' }) },
      scriptWriter: { generateScript: async strategy => ({ title: strategy.topic, fullScript: 'Complete script.' }) },
      thumbnailDesigner: { generateThumbnail: async () => ({ path: 'thumbnail.png' }) },
      seoOptimizer: { optimize: async script => ({ title: script.title, description: 'Description', tags: ['test'] }) },
      production: { processContent: async input => ({
        id: 'null-context-production', status: 'ready', ...input, assets: {}, timeline: {},
        scheduledPublishTime: new Date(Date.now() + 86400000).toISOString(), priority: 50
      }) },
      publishing: { scheduleContent: async () => null }
    };
    const generated = await pipeline.generateContent(null, null, 'short', { strategyContext: null });
    if (generated.contentId !== 'null-context-production') {
      throw new Error('A null manual strategy context still prevented generation');
    }

    this.logger.info('Open issue regression test completed successfully');
  }

  async testResumableGenerationCheckpoints() {
    const fs = require('fs').promises;
    const os = require('os');
    const { YouTubeAutomationAgent } = require('./index');
    const { GenerationRecoveryService } = require('./utils/generation-recovery-service');
    const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'yaa-recovery-'));
    const db = new Database();
    db.dbPath = path.join(directory, 'recovery.db');
    await db.initialize();

    const thumbnailPath = path.join(directory, 'thumbnail.jpg');
    const videoPath = path.join(directory, 'video.mp4');
    await fs.writeFile(thumbnailPath, Buffer.from('thumbnail'));
    await fs.writeFile(videoPath, Buffer.from('video'));
    const strategy = {
      topic: 'Checkpointed automation',
      contentType: 'Tutorial',
      requestedStyle: 'tutorial',
      requestedLengthKey: 'short'
    };
    const script = {
      title: 'Checkpointed automation',
      fullScript: 'A complete script that can be reused after an interrupted generation run.',
      mainContent: [{ text: 'Reusable content' }]
    };
    let strategyCalls = 0;
    let scriptCalls = 0;
    let productionCalls = 0;

    try {
      const agent = new YouTubeAutomationAgent();
      agent.db = db;
      agent.recovery = new GenerationRecoveryService(db, {
        logger: agent.logger,
        baseDelayMs: 0,
        updateJobStage: (...args) => agent.updateJobStage(...args)
      });
      agent.readiness = { assertReady: async () => true };
      agent.operator = {
        runQualityChecks: async () => ({ passed: true, score: 100, checks: [{ passed: true }], blockingFailures: [] }),
        notify: async () => null
      };
      agent.agents = {
        strategy: { generateContentStrategy: async () => { strategyCalls++; return strategy; } },
        scriptWriter: { generateScript: async () => { scriptCalls++; return script; } },
        thumbnailDesigner: { generateThumbnail: async () => ({ path: thumbnailPath, concept: {} }) },
        seoOptimizer: { optimize: async () => ({ title: script.title, description: 'A complete description.', tags: ['automation'] }) },
        production: {
          processContent: async input => {
            productionCalls++;
            return {
              id: `recovery-production-${Date.now()}`,
              status: 'ready',
              ...input,
              assets: {
                finalVideo: { path: videoPath, simulated: false },
                thumbnail: { path: thumbnailPath }
              },
              timeline: {},
              scheduledPublishTime: new Date(Date.now() + 86400000).toISOString(),
              priority: 50,
              estimatedDuration: '2:00'
            };
          }
        },
        publishing: { scheduleContent: async () => null }
      };

      const job = await db.createGenerationJob({
        topic: strategy.topic,
        style: 'tutorial',
        length: 'short',
        source: 'manual',
        strategyContext: { objective: 'Test recovery' }
      });
      await db.saveGenerationCheckpoint(job.id, 'strategy', {
        status: 'completed', artifact: strategy, completedAt: new Date().toISOString()
      });
      await db.saveGenerationCheckpoint(job.id, 'script', {
        status: 'completed', artifact: script, completedAt: new Date().toISOString()
      });
      await db.updateGenerationJob(job.id, { status: 'running', stage: 'thumbnail', progress: 40 });
      await db.markInterruptedJobs();
      const interrupted = await db.getGenerationJob(job.id);
      if (interrupted.status !== 'interrupted' || interrupted.stage !== 'thumbnail') {
        throw new Error('Restart recovery did not preserve the interrupted stage');
      }

      const resumed = await agent.resumeGenerationJob(job.id);
      if (resumed.details?.resumeFrom !== 'thumbnail') {
        throw new Error('Resume did not select the first incomplete stage');
      }
      await agent.waitForGenerationJob(job.id);
      const completed = await db.getGenerationJob(job.id);
      const checkpoints = await db.listGenerationCheckpoints(job.id);
      if (
        completed.status !== 'completed' ||
        checkpoints.filter(item => item.status === 'completed').length !== 6 ||
        strategyCalls !== 0 || scriptCalls !== 0 || productionCalls !== 1 ||
        !completed.details.reusedStages.includes('strategy') || !completed.details.reusedStages.includes('script')
      ) {
        throw new Error('Generation did not resume from verified checkpoints');
      }

      let transientAttempts = 0;
      const transientJob = await db.createGenerationJob({ topic: 'Transient retry' });
      const recovered = await agent.recovery.run(transientJob.id, 'strategy', 10, async () => {
        transientAttempts++;
        if (transientAttempts === 1) {
          const error = new Error('Temporary provider failure');
          error.status = 503;
          throw error;
        }
        return { topic: 'Recovered strategy' };
      });
      const transientCheckpoint = await db.getGenerationCheckpoint(transientJob.id, 'strategy');
      if (recovered.topic !== 'Recovered strategy' || transientAttempts !== 2 || transientCheckpoint.attempt_count !== 2) {
        throw new Error('A retry-safe transient stage failure was not recovered with bounded attempts');
      }

      const invalidJob = await db.createGenerationJob({ topic: 'Invalid dependency' });
      await db.saveGenerationCheckpoint(invalidJob.id, 'strategy', {
        status: 'completed', artifact: {}, completedAt: new Date().toISOString()
      });
      await db.saveGenerationCheckpoint(invalidJob.id, 'script', {
        status: 'completed', artifact: script, completedAt: new Date().toISOString()
      });
      await agent.recovery.run(invalidJob.id, 'strategy', 10, async () => ({ topic: 'Rebuilt dependency' }));
      if (await db.getGenerationCheckpoint(invalidJob.id, 'script')) {
        throw new Error('A stale downstream checkpoint survived invalid upstream artifact recovery');
      }
    } finally {
      await db.close();
      await fs.rm(directory, { recursive: true, force: true });
    }

    this.logger.info('Resumable generation checkpoints test completed successfully');
  }

  async testAPIValidationAndSecurity() {
    const { YouTubeAutomationAgent } = require('./index');
    const agent = new YouTubeAutomationAgent();

    if (typeof agent.validateGenerateRequestBody !== 'function') {
      throw new Error('validateGenerateRequestBody is not implemented');
    }
    if (typeof agent.requireAPIKey !== 'function') {
      throw new Error('requireAPIKey is not implemented');
    }

    const valid = agent.validateGenerateRequestBody({
      topic: 'Node automation',
      style: 'tutorial'
    });
    if (!valid.valid || valid.value.topic !== 'Node automation') {
      throw new Error('Valid generate request was rejected');
    }

    const invalidTopic = agent.validateGenerateRequestBody({ topic: 123 });
    if (invalidTopic.valid || invalidTopic.status !== 400) {
      throw new Error('Non-string topic was not rejected');
    }

    // The dashboard's "Generate Content Now" button sends an explicit null topic
    // to mean "pick a trending topic for me". null must be accepted, not rejected.
    const dashboardPayload = agent.validateGenerateRequestBody({ topic: null, style: 'story' });
    if (!dashboardPayload.valid) {
      throw new Error(`Dashboard generate payload was rejected: ${dashboardPayload.error}`);
    }
    if (dashboardPayload.value.topic !== null || dashboardPayload.value.style !== 'story') {
      throw new Error('Null topic was not normalised to an auto-selected topic');
    }

    const nullStyle = agent.validateGenerateRequestBody({ topic: 'Node automation', style: null });
    if (!nullStyle.valid || nullStyle.value.style !== null) {
      throw new Error('Null style was not accepted as "no style preference"');
    }

    const nullLength = agent.validateGenerateRequestBody({ topic: null, style: null, length: null });
    if (!nullLength.valid || nullLength.value.length !== 'medium') {
      throw new Error('Null length did not fall back to the default length');
    }

    const blankTopic = agent.validateGenerateRequestBody({ topic: '   ' });
    if (!blankTopic.valid || blankTopic.value.topic !== null) {
      throw new Error('Whitespace-only topic was not normalised to null');
    }

    const invalidStyle = agent.validateGenerateRequestBody({ style: 'x'.repeat(51) });
    if (invalidStyle.valid || invalidStyle.status !== 400) {
      throw new Error('Overlong style was not rejected');
    }

    const previousKey = process.env.API_KEY;
    process.env.API_KEY = 'test-secret';
    const middleware = agent.requireAPIKey();

    let rejectedNextCalled = false;
    const rejectedResponse = this.createMockResponse();
    middleware({ get: () => 'wrong-secret' }, rejectedResponse, () => {
      rejectedNextCalled = true;
    });

    if (rejectedNextCalled || rejectedResponse.statusCode !== 401) {
      throw new Error('Invalid API key was not rejected');
    }

    let acceptedNextCalled = false;
    const acceptedResponse = this.createMockResponse();
    middleware({ get: () => 'test-secret' }, acceptedResponse, () => {
      acceptedNextCalled = true;
    });

    if (!acceptedNextCalled || acceptedResponse.statusCode) {
      throw new Error('Valid API key was not accepted');
    }

    if (previousKey === undefined) {
      delete process.env.API_KEY;
    } else {
      process.env.API_KEY = previousKey;
    }

    this.logger.info('API validation and security test completed successfully');
  }

  createMockResponse() {
    return {
      statusCode: null,
      body: null,
      status(code) {
        this.statusCode = code;
        return this;
      },
      json(payload) {
        this.body = payload;
        return this;
      }
    };
  }

  async testPublishingSafety() {
    const { PublishingSchedulingAgent } = require('./agents/publishing-scheduling-agent');
    const intentionalAudio = {
      intentionalSilence: true,
      silenceReason: 'This test fixture is intentionally silent.',
      silenceConfirmedAt: new Date().toISOString()
    };
    const agent = new PublishingSchedulingAgent({
      updateScheduleEntry: async () => {}
    }, {});

    agent.publishQueue = [
      { productionId: 'prod-a', title: 'A', status: 'scheduled', metadata: { audio: intentionalAudio } },
      { productionId: 'prod-b', title: 'B', status: 'scheduled', metadata: { audio: intentionalAudio } }
    ];
    agent.uploadToYouTube = async () => ({ id: 'youtube-1' });

    await agent.publishContent('prod-a');

    if (agent.publishQueue.length !== 1 || agent.publishQueue[0].productionId !== 'prod-b') {
      throw new Error('publishContent removed the wrong publish queue entries');
    }

    const missingNarration = new PublishingSchedulingAgent({ updateScheduleEntry: async () => {} }, {});
    missingNarration.publishQueue = [{ productionId: 'prod-no-audio', status: 'scheduled', metadata: {} }];
    missingNarration.uploadToYouTube = async () => { throw new Error('Upload must not start without narration'); };
    let narrationPublishBlocked = false;
    try {
      await missingNarration.publishContent('prod-no-audio');
    } catch (error) {
      narrationPublishBlocked = error.code === 'NARRATION_REQUIRED';
    }
    if (!narrationPublishBlocked) throw new Error('Publishing accepted a production without narration evidence');

    let missingFileRejected = false;
    try {
      await agent.getVideoStream(path.join(__dirname, 'data', 'missing-placeholder.mp4'));
    } catch (error) {
      missingFileRejected = /video file not found/.test(error.message);
    }

    if (!missingFileRejected) {
      throw new Error('getVideoStream did not reject a missing video file');
    }

    let uncertainUpdates = [];
    const uncertain = new PublishingSchedulingAgent({
      updateScheduleEntry: async entry => uncertainUpdates.push({ ...entry })
    }, {});
    uncertain.publishQueue = [
      { id: 'schedule-uncertain', productionId: 'prod-uncertain', title: 'Uncertain', status: 'scheduled', metadata: { audio: intentionalAudio } }
    ];
    let uploadAttempts = 0;
    uncertain.uploadToYouTube = async entry => {
      uploadAttempts++;
      entry.uploadAttempted = true;
      const error = new Error('socket closed during upload');
      error.code = 'ECONNRESET';
      throw error;
    };
    let uncertainBlocked = false;
    try {
      await uncertain.publishContent('prod-uncertain');
    } catch (error) {
      uncertainBlocked = error.code === 'UPLOAD_OUTCOME_UNKNOWN';
    }
    try {
      await uncertain.publishContent('prod-uncertain');
    } catch (error) {
      uncertainBlocked = uncertainBlocked && error.code === 'UPLOAD_OUTCOME_UNKNOWN';
    }
    if (!uncertainBlocked || uploadAttempts !== 1 || uncertainUpdates.at(-1)?.status !== 'reconciliation_required') {
      throw new Error('An uncertain upload outcome was retried or failed to require reconciliation');
    }

    let reconciliationCalls = 0;
    const recorded = {
      id: 'schedule-recorded', productionId: 'prod-recorded', title: 'Recorded', status: 'uploaded',
      youtubeId: 'youtube-existing', metadata: { audio: intentionalAudio }
    };
    const reconcile = new PublishingSchedulingAgent({
      getLatestScheduleEntry: async () => recorded,
      updateScheduleEntry: async () => {}
    }, {});
    reconcile.youtube = {
      videos: {
        list: async () => {
          reconciliationCalls++;
          return { data: { items: [{ id: 'youtube-existing' }] } };
        }
      }
    };
    reconcile.uploadToYouTube = async () => {
      throw new Error('A recorded upload must never be uploaded again');
    };
    const reconciled = await reconcile.publishContent('prod-recorded');
    if (reconciled.status !== 'published' || reconciliationCalls !== 1) {
      throw new Error('A recorded YouTube upload was not reconciled idempotently');
    }

    let deletedScheduleId = null;
    const scheduleActions = new PublishingSchedulingAgent({
      updateScheduleEntry: async () => {},
      deleteScheduleEntry: async id => { deletedScheduleId = id; }
    }, {});
    scheduleActions.publishQueue = [{
      id: 'schedule-actions', productionId: 'prod-actions', title: 'Actions', status: 'scheduled',
      publishTime: new Date(Date.now() + 3600000).toISOString(), metadata: { audio: intentionalAudio }
    }];
    const future = new Date(Date.now() + 7200000).toISOString();
    const rescheduled = await scheduleActions.rescheduleContent('prod-actions', future);
    if (rescheduled.publishTime !== future || rescheduled.status !== 'scheduled') {
      throw new Error('Scheduled content could not be rescheduled');
    }
    await scheduleActions.deleteScheduledContent('prod-actions');
    if (deletedScheduleId !== 'schedule-actions' || scheduleActions.publishQueue.length) {
      throw new Error('Deleting a schedule did not preserve content while removing the queue entry');
    }

    let uploadMetadata = null;
    const immediate = new PublishingSchedulingAgent({ updateScheduleEntry: async () => {} }, {});
    immediate.youtube = {
      videos: { insert: async request => { uploadMetadata = request.requestBody; return { data: { id: 'youtube-now' } }; } },
      thumbnails: { set: async () => {} }, captions: { insert: async () => {} }
    };
    immediate.getVideoStream = async () => ({ fixture: true });
    await immediate.uploadToYouTube({
      id: 'schedule-now', publishTime: new Date().toISOString(),
      metadata: { seo: { title: 'Publish now', description: 'Immediate upload.', tags: ['test'] }, video: { path: 'fixture.mp4' }, privacyStatus: 'public' }
    }, { publishNow: true });
    if (uploadMetadata?.status?.privacyStatus !== 'public' || uploadMetadata?.status?.publishAt !== undefined) {
      throw new Error('Publish now still sent a stale scheduled publishAt value');
    }

    this.logger.info('Publishing safety test completed successfully');
  }

  async testCredentialValidation() {
    const { PROVIDERS, AITextService } = require('./utils/ai-text-service');
    const manager = new CredentialManager();

    // Isolate the test from any API keys set in the environment
    const envKeys = [...Object.values(PROVIDERS).map(p => p.envKey), 'GEMINI_API_KEY', 'MINIMAX_API_KEY'];
    const savedEnv = {};
    for (const key of envKeys) {
      savedEnv[key] = process.env[key];
      delete process.env[key];
    }

    try {
      manager.credentials = { youtube: { client_id: 'x' }, gemini: { apiKey: 'gm-test' } };
      if (manager.getMissingCredentials().length !== 0) {
        throw new Error('Gemini-only configuration was incorrectly reported as missing credentials');
      }

      manager.credentials = { youtube: { client_id: 'x' }, aiProvider: { provider: 'openrouter', apiKey: 'sk-or-test' } };
      if (manager.getMissingCredentials().length !== 0) {
        throw new Error('OpenRouter configuration was incorrectly reported as missing credentials');
      }

      manager.credentials = { youtube: { client_id: 'x' } };
      const missingProvider = manager.getMissingCredentials();
      if (missingProvider.length !== 1 || !/AI provider/.test(missingProvider[0])) {
        throw new Error('Missing AI provider was not detected');
      }

      manager.credentials = { openai: { apiKey: 'sk-test' } };
      const missingYouTube = manager.getMissingCredentials();
      if (missingYouTube.length !== 1 || missingYouTube[0] !== 'youtube') {
        throw new Error('Missing YouTube credentials were not detected');
      }

      // MINIMAX_API_KEY is the H3 video key. It must not count as a text
      // provider or pull a Gemini user onto MiniMax text.
      process.env.MINIMAX_API_KEY = 'mm-video-test';
      manager.credentials = { youtube: { client_id: 'x' } };
      if (manager.getMissingCredentials().length !== 1) {
        throw new Error('A MiniMax video key was treated as an AI text provider');
      }
      const geminiText = new AITextService({ gemini: { apiKey: 'gm-test' } });
      if (geminiText.providerName !== 'Google Gemini') {
        throw new Error('A MiniMax video key switched the text provider away from Gemini');
      }
      process.env.MINIMAX_TEXT_API_KEY = 'mm-text-test';
      const minimaxText = new AITextService({});
      if (minimaxText.providerName !== 'MiniMax' || minimaxText.model !== PROVIDERS.minimax.defaultModel) {
        throw new Error('MINIMAX_TEXT_API_KEY did not select MiniMax text generation');
      }
    } finally {
      for (const key of envKeys) {
        if (savedEnv[key] === undefined) {
          delete process.env[key];
        } else {
          process.env[key] = savedEnv[key];
        }
      }
    }

    this.logger.info('Credential validation test completed successfully');
  }

  async testAITextServiceTokenParams() {
    const { AITextService, PROVIDERS } = require('./utils/ai-text-service');

    const envKeys = [...Object.values(PROVIDERS).map(p => p.envKey), 'GEMINI_API_KEY', 'AI_MODEL', 'OPENAI_MODEL', 'GEMINI_MODEL'];
    const savedEnv = {};
    for (const key of envKeys) {
      savedEnv[key] = process.env[key];
      delete process.env[key];
    }
    try {
      // Regression: walkthrough.js and credential-manager.js save OpenAI under
      // credentials.openai (not credentials.aiProvider). AITextService must read it
      // and respect the chosen model.
      const openaiFromCreds = new AITextService({
        openai: { apiKey: 'test-key', model: 'gpt-6.2-astra' }
      });
      if (!openaiFromCreds.isAvailable() || openaiFromCreds.providerName !== 'OpenAI' || openaiFromCreds.model !== 'gpt-6.2-astra') {
        throw new Error('AITextService must initialize OpenAI and its chosen model from credentials.openai');
      }

      const service = new AITextService({
        aiProvider: { provider: 'openai', apiKey: 'test-key', model: 'gpt-6.2-sol' }
      });

      // Newer OpenAI models (gpt-5.x) reject max_tokens — the request must use
      // max_completion_tokens, never the legacy spelling.
      const calls = [];
      service.client.chat.completions.create = async (params) => {
        calls.push(params);
        return { choices: [{ message: { content: '{"ok":true}' } }] };
      };

      const result = await service.generateText('test prompt', { maxTokens: 512 });
      if (result !== '{"ok":true}') throw new Error('generateText did not return the model content');
      if (calls[0].max_completion_tokens !== 512) {
        throw new Error('Modern models must receive max_completion_tokens, not max_tokens');
      }
      if (calls[0].max_tokens !== undefined) {
        throw new Error('Legacy max_tokens must not be sent to modern models');
      }

      // Legacy models reject max_completion_tokens with a 400 — the service must
      // retry the identical request using max_tokens.
      let attempt = 0;
      service.client.chat.completions.create = async (_params) => {
        attempt++;
        if (attempt === 1) {
          const err = new Error("Unsupported parameter: 'max_completion_tokens' is not supported with this model.");
          err.status = 400;
          throw err;
        }
        return { choices: [{ message: { content: 'legacy-ok' } }] };
      };
      const legacyResult = await service.generateText('legacy prompt');
      if (legacyResult !== 'legacy-ok') throw new Error('Legacy fallback did not return content');
      if (attempt !== 2) throw new Error('Expected exactly one retry with max_tokens');

      // Some reasoning models reject any explicit non-default temperature. The
      // request should be retried once without that optional parameter while
      // preserving the modern token parameter and all other request details.
      const temperatureCalls = [];
      service.client.chat.completions.create = async (params) => {
        temperatureCalls.push(params);
        if (temperatureCalls.length === 1) {
          const err = new Error("Unsupported value: 'temperature' does not support 0.2 with this model. Only the default (1) value is supported.");
          err.status = 400;
          throw err;
        }
        return { choices: [{ message: { content: 'temperature-ok' } }] };
      };
      const temperatureResult = await service.generateText('temperature prompt', { maxTokens: 321, temperature: 0.2 });
      if (temperatureResult !== 'temperature-ok') throw new Error('Temperature fallback did not return content');
      if (temperatureCalls.length !== 2) throw new Error('Expected exactly one retry without temperature');
      if (temperatureCalls[0].temperature !== 0.2 || temperatureCalls[0].max_completion_tokens !== 321) {
        throw new Error('Initial request did not preserve the requested sampling and token parameters');
      }
      if ('temperature' in temperatureCalls[1] || temperatureCalls[1].max_completion_tokens !== 321) {
        throw new Error('Temperature retry must omit only temperature and preserve max_completion_tokens');
      }

      // Do not hide unrelated 400s merely because their message mentions temperature.
      let invalidTemperatureAttempts = 0;
      service.client.chat.completions.create = async () => {
        invalidTemperatureAttempts++;
        const err = new Error('temperature must be between 0 and 2');
        err.status = 400;
        throw err;
      };
      let invalidTemperatureRejected = false;
      try {
        await service.generateText('invalid temperature prompt', { temperature: 3 });
      } catch (error) {
        invalidTemperatureRejected = /between 0 and 2/i.test(error.message);
      }
      if (!invalidTemperatureRejected || invalidTemperatureAttempts !== 1) {
        throw new Error('Unrelated temperature validation errors must surface without retry');
      }

      // An empty model body must surface as a descriptive error, not the cryptic
      // "Unexpected end of JSON input" the agents used to log.
      service.client.chat.completions.create = async () => ({ choices: [{ message: { content: '' } }] });
      let emptyRejected = false;
      try {
        await service.generateText('empty prompt');
      } catch (error) {
        emptyRejected = /empty response/i.test(error.message);
      }
      if (!emptyRejected) {
        throw new Error('Empty response was not rejected with a descriptive error');
      }

      // Gemini 3.5+ and Gemini 4 reject/deprecate sampling parameters. Keep the
      // latest Gemini models on the parameter-safe request path.
      const geminiCalls = [];
      const geminiService = Object.create(AITextService.prototype);
      geminiService.gemini = {
        models: {
          generateContent: async (params) => {
            geminiCalls.push(params);
            return { text: 'gemini-ok' };
          }
        }
      };
      geminiService.client = null;
      geminiService.providerName = 'Google Gemini';

      for (const model of ['gemini-4-hydrogen', 'gemini-4-neon', 'gemini-4-carbon', 'gemini-3.8-flash']) {
        geminiCalls.length = 0;
        geminiService.model = model;
        const geminiResult = await geminiService.generateText('gemini prompt', { temperature: 0.2 });
        if (geminiResult !== 'gemini-ok') throw new Error('Gemini generation did not return content');
        if (geminiCalls[0].config.temperature !== undefined) {
          throw new Error(`${model} must not receive the deprecated temperature parameter`);
        }
      }
      geminiCalls.length = 0;
      geminiService.model = 'gemini-3.1-pro-preview';
      await geminiService.generateText('gemini prompt', { temperature: 0.2 });
      if (geminiCalls[0].config.temperature !== 0.2) {
        throw new Error('Gemini 3.1 lost its temperature parameter');
      }
    } finally {
      for (const key of envKeys) {
        if (savedEnv[key] === undefined) delete process.env[key];
        else process.env[key] = savedEnv[key];
      }
    }

    this.logger.info('AI text service token parameter test completed successfully');
  }

  async testPlaceholderSchedulingGuard() {
    const { PublishingSchedulingAgent } = require('./agents/publishing-scheduling-agent');
    const agent = new PublishingSchedulingAgent({
      saveScheduleEntry: async () => {}
    }, {});

    const simulated = await agent.scheduleContent({
      id: 'prod-simulated',
      script: { title: 'Simulated' },
      assets: { finalVideo: { path: 'video.mp4.assembly.json', simulated: true } }
    });
    if (simulated !== null) {
      throw new Error('Simulated production was scheduled for publishing');
    }

    const missingVideo = await agent.scheduleContent({
      id: 'prod-missing',
      script: { title: 'Missing' },
      assets: {}
    });
    if (missingVideo !== null) {
      throw new Error('Production without a final video was scheduled for publishing');
    }

    const missingNarration = await agent.scheduleContent({
      id: 'prod-no-narration', script: { title: 'No narration' }, priority: 50,
      scheduledPublishTime: new Date().toISOString(),
      assets: { finalVideo: { path: 'video.mp4' } }, seo: {}
    });
    if (missingNarration !== null) throw new Error('Production without narration was scheduled for publishing');

    const real = await agent.scheduleContent({
      id: 'prod-real',
      script: { title: 'Real' },
      priority: 50,
      scheduledPublishTime: new Date().toISOString(),
      assets: {
        finalVideo: { path: 'video.mp4' }, thumbnail: {}, captions: {},
        audio: {
          intentionalSilence: true,
          silenceReason: 'This fixture intentionally uses a silent timeline.',
          silenceConfirmedAt: new Date().toISOString()
        }
      },
      seo: {}
    });
    if (!real || agent.publishQueue.length !== 1) {
      throw new Error('Real production was not scheduled for publishing');
    }

    this.logger.info('Placeholder scheduling guard test completed successfully');
  }

  async testFFmpegResolution() {
    const fs = require('fs').promises;
    const os = require('os');
    const { getFFmpegPath, getMediaDuration, checkFFmpeg, runFFmpeg, ffmpegInstallHint } = require('./utils/ffmpeg');

    const ffmpegPath = getFFmpegPath();
    if (typeof ffmpegPath !== 'string' || ffmpegPath.length === 0) {
      throw new Error('getFFmpegPath did not return a usable path');
    }

    const available = await checkFFmpeg();
    if (typeof available !== 'boolean') {
      throw new Error('checkFFmpeg did not return a boolean');
    }

    if (!/FFmpeg/i.test(ffmpegInstallHint())) {
      throw new Error('ffmpegInstallHint did not return install guidance');
    }

    if (available) {
      const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'yaa-duration-'));
      try {
        const audioPath = path.join(directory, 'duration.m4a');
        await runFFmpeg(['-y', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=1', '-c:a', 'aac', audioPath]);
        const duration = await getMediaDuration(audioPath);
        if (duration < 0.9 || duration > 1.2) throw new Error(`Media duration probe returned ${duration}`);
      } finally {
        await fs.rm(directory, { recursive: true, force: true });
      }
    }

    this.logger.info(`FFmpeg resolution test completed (binary: ${ffmpegPath}, available: ${available})`);
  }

  async testGeminiMediaProvider() {
    const { AIVideoGenerator } = require('./utils/ai-video-generator');
    const fs = require('fs').promises;
    const os = require('os');
    const sharp = require('sharp');

    const envKeys = ['OPENAI_API_KEY', 'GEMINI_API_KEY', 'REPLICATE_API_KEY', 'ELEVENLABS_API_KEY'];
    const savedEnv = {};
    const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'yaa-gemini-image-'));
    for (const key of envKeys) {
      savedEnv[key] = process.env[key];
      delete process.env[key];
    }

    try {
      const geminiOnly = new AIVideoGenerator({ gemini: { apiKey: 'test-key' } });
      if (!geminiOnly.gemini) {
        throw new Error('Gemini media service was not initialized from gemini credentials');
      }
      if (geminiOnly.openai) {
        throw new Error('OpenAI client initialized without a key');
      }

      const thoughtImage = await sharp({
        create: { width: 64, height: 64, channels: 3, background: '#ff0000' }
      }).jpeg().toBuffer();
      const finalImage = await sharp({
        create: { width: 320, height: 180, channels: 3, background: '#0066ff' }
      }).webp().toBuffer();
      let imageRequest = null;
      geminiOnly.gemini.models.generateContent = async request => {
        imageRequest = request;
        return {
          candidates: [{
            content: {
              parts: [
                { thought: true, inlineData: { mimeType: 'image/jpeg', data: thoughtImage.toString('base64') } },
                { text: 'Rendering the final image.' },
                { inlineData: { mimeType: 'image/webp', data: finalImage.toString('base64') } }
              ]
            }
          }]
        };
      };

      const outputPath = path.join(directory, 'gemini-output.png');
      await geminiOnly.generateGeminiImage('Create a blue widescreen test image', outputPath);
      const metadata = await sharp(outputPath).metadata();
      if (metadata.format !== 'png' || metadata.width !== 320 || metadata.height !== 180) {
        throw new Error('Gemini final image was not selected and normalized to the requested file format');
      }
      if (
        imageRequest?.config?.responseModalities?.[0] !== 'IMAGE' ||
        imageRequest?.config?.imageConfig?.aspectRatio !== '16:9'
      ) {
        throw new Error('Gemini image request did not require a widescreen image response');
      }

      const none = new AIVideoGenerator({});
      if (none.gemini || none.openai) {
        throw new Error('Media services initialized without any credentials');
      }
    } finally {
      for (const key of envKeys) {
        if (savedEnv[key] === undefined) {
          delete process.env[key];
        } else {
          process.env[key] = savedEnv[key];
        }
      }
      await fs.rm(directory, { recursive: true, force: true }).catch(() => {});
    }

    this.logger.info('Gemini media provider selection test completed successfully');
  }

  async testSlideshowRenderer() {
    const { AIVideoGenerator } = require('./utils/ai-video-generator');
    const { checkFFmpeg, getMediaDuration } = require('./utils/ffmpeg');
    const fs = require('fs').promises;
    const os = require('os');

    if (!(await checkFFmpeg())) {
      this.logger.warn('FFmpeg unavailable — skipping slideshow renderer test');
      return;
    }

    const sharp = require('sharp');
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'yaa-slides-'));

    try {
      const stills = [];
      for (let i = 0; i < 3; i++) {
        const stillPath = path.join(dir, `slide_${i}.png`);
        await sharp({
          create: { width: 320, height: 180, channels: 3, background: { r: 60 * i, g: 80, b: 160 } }
        }).png().toFile(stillPath);
        stills.push(stillPath);
      }

      const generator = new AIVideoGenerator({});
      if (generator.parseDurationSeconds('2:05') !== 125 || generator.parseDurationSeconds('1:02:03') !== 3723) {
        throw new Error('Human-readable production durations are not converted to timeline seconds');
      }

      const embeddedAssets = await generator.filterImageAssets(stills);
      if (embeddedAssets.length !== stills.length || embeddedAssets.some(asset => !asset.startsWith('data:image/png;base64,'))) {
        throw new Error('Slideshow image assets were not embedded as browser-safe image data');
      }
      const { chromium } = require('playwright');
      let browser = null;
      try {
        browser = await chromium.launch();
      } catch (error) {
        if (!/Executable doesn't exist|playwright install/i.test(error.message)) throw error;
        this.logger.warn('Chromium is not installed — verified browser-safe image embedding without the live browser assertion');
      }
      if (browser) {
        try {
          const page = await browser.newPage();
          await page.setContent(generator.createSlideshowHTML({ title: 'Image loading test' }, embeddedAssets));
          const imageState = await page.$$eval('.background-image', images => images.map(image => ({
            complete: image.complete,
            width: image.naturalWidth,
            height: image.naturalHeight
          })));
          if (!imageState.length || imageState.some(image => !image.complete || !image.width || !image.height)) {
            throw new Error('Embedded slideshow images did not load in Chromium');
          }
        } finally {
          await browser.close();
        }
      }

      const videoPath = path.join(dir, 'out.mp4');
      await generator.renderSlidesToVideo(stills, 6, videoPath);

      const stats = await fs.stat(videoPath);
      if (!stats.size) {
        throw new Error('Rendered slideshow video is empty');
      }
      const renderedDuration = await getMediaDuration(videoPath);
      if (renderedDuration < 5.8 || renderedDuration > 6.2) {
        throw new Error(`Crossfades changed the requested 6s slideshow duration to ${renderedDuration}s`);
      }

      // Missing narration must fail closed unless the operator explicitly confirmed silence.
      const finalPath = path.join(dir, 'final.mp4');
      let missingNarrationBlocked = false;
      try {
        await generator.addAudioToVideo(videoPath, path.join(dir, 'missing.mp3'), finalPath);
      } catch (error) {
        missingNarrationBlocked = error.code === 'NARRATION_REQUIRED';
      }
      if (!missingNarrationBlocked) throw new Error('Missing narration silently produced a final video');
      await generator.addAudioToVideo(videoPath, path.join(dir, 'missing.mp3'), finalPath, { allowSilent: true });
      const finalStats = await fs.stat(finalPath);
      if (!finalStats.size) {
        throw new Error('Explicit intentional-silence assembly did not produce a video');
      }

      const hybridPath = path.join(dir, 'hybrid.mp4');
      await generator.renderMediaTimeline([
        { type: 'video', path: videoPath, duration: 1 },
        { type: 'image', path: stills[0], duration: 1 }
      ], hybridPath);
      const hybridStats = await fs.stat(hybridPath);
      if (!hybridStats.size) throw new Error('Hybrid provider/still timeline did not produce a video');

      // A clip shorter than its slot is looped, but the looped input is bounded
      // to the slot so FFmpeg stops decoding once the timeline is filled.
      const shortClipPath = path.join(dir, 'short-clip.mp4');
      await generator.renderMediaTimeline([{ type: 'image', path: stills[1], duration: 1 }], shortClipPath);
      const loopedPath = path.join(dir, 'looped.mp4');
      const loopStarted = Date.now();
      await generator.renderMediaTimeline([
        { type: 'video', path: shortClipPath, duration: 2.5 },
        { type: 'image', path: stills[2], duration: 1 }
      ], loopedPath);
      const loopedDuration = await getMediaDuration(loopedPath);
      if (loopedDuration < 3.3 || loopedDuration > 3.7) {
        throw new Error(`Looped provider clip did not fill its 2.5s slot exactly; timeline is ${loopedDuration}s`);
      }
      if (Date.now() - loopStarted > 60000) throw new Error('Looped provider clip input was not bounded');
    } finally {
      await fs.rm(dir, { recursive: true, force: true }).catch(() => {});
    }

    this.logger.info('Slideshow renderer test completed successfully');
  }

  async testSlideshowDurationSelection() {
    const { AIVideoGenerator } = require('./utils/ai-video-generator');
    const script = {
      hook: { text: 'Hi.' },
      introduction: { greeting: '', topicIntro: '' },
      mainContent: { sections: [] },
      conclusion: { finalThought: '' }
    };

    let probedPath = null;
    const measuredGenerator = new AIVideoGenerator({}, {
      getMediaDuration: async audioPath => {
        probedPath = audioPath;
        return 40;
      }
    });
    const measuredDuration = await measuredGenerator.resolveSlideshowDuration(script, 'narration.mp3');
    if (probedPath !== 'narration.mp3' || measuredDuration !== 40.5) {
      throw new Error(`Slideshow duration must use real narration length plus margin; got ${measuredDuration}`);
    }

    const fallbackGenerator = new AIVideoGenerator({}, {
      getMediaDuration: async () => { throw new Error('probe unavailable'); }
    });
    const fallbackDuration = await fallbackGenerator.resolveSlideshowDuration(script, 'narration.mp3');
    if (fallbackDuration !== 30) {
      throw new Error(`Unavailable narration probe must use the 30s script estimate; got ${fallbackDuration}`);
    }

    this.logger.info('Slideshow duration selection test completed successfully');
  }

  async testEvergreenTopics() {
    const { ContentStrategyAgent } = require('./agents/content-strategy-agent');
    const agent = new ContentStrategyAgent(null, {});
    agent.historicalPerformance = [];

    // Single scraped keywords must never become video topics
    agent.trendingTopics = [{ topic: 'crown', score: 5 }, { topic: 'official', score: 3 }];
    const fallback = agent.selectOptimalTopic();
    if (!fallback.topic.includes(' ') || fallback.topic.length < 8) {
      throw new Error(`Template mode produced a junk topic: "${fallback.topic}"`);
    }

    // A readable multi-word trend should be used when available
    agent.trendingTopics = [{ topic: 'artificial intelligence explained', score: 5 }];
    const readable = agent.selectOptimalTopic();
    if (readable.topic !== 'artificial intelligence explained') {
      throw new Error(`Readable trending topic was not selected: "${readable.topic}"`);
    }

    this.logger.info('Evergreen template topics test completed successfully');
  }

  async testWalkthroughModule() {
    const { SetupWalkthrough, AI_PROVIDER_GUIDE, VIDEO_PROVIDER_GUIDE } = require('./walkthrough');
    const { PROVIDERS, GEMINI_MODELS, GEMINI_DEFAULT_MODEL } = require('./utils/ai-text-service');

    const walkthrough = new SetupWalkthrough();
    if (typeof walkthrough.run !== 'function') {
      throw new Error('SetupWalkthrough.run is not implemented');
    }

    // Every guided provider must be complete and coherent
    for (const [id, guide] of Object.entries(AI_PROVIDER_GUIDE)) {
      for (const field of ['label', 'keyUrl', 'instructions', 'models', 'defaultModel', 'save', 'validationCreds']) {
        if (!guide[field]) {
          throw new Error(`Provider guide "${id}" is missing "${field}"`);
        }
      }
      if (!guide.models.includes(guide.defaultModel)) {
        throw new Error(`Provider guide "${id}" default model is not in its model list`);
      }

      // save() must produce credentials that pass validation
      const credentials = {};
      guide.save(credentials, 'test-key', guide.defaultModel);
      const manager = new CredentialManager();
      manager.credentials = { youtube: { client_id: 'x' }, ...credentials };

      const envKeys = [...Object.values(PROVIDERS).map(p => p.envKey), 'GEMINI_API_KEY'];
      const savedEnv = {};
      for (const key of envKeys) {
        savedEnv[key] = process.env[key];
        delete process.env[key];
      }
      try {
        if (manager.getMissingCredentials().length !== 0) {
          throw new Error(`Provider guide "${id}" save() output fails credential validation`);
        }
      } finally {
        for (const key of envKeys) {
          if (savedEnv[key] === undefined) {
            delete process.env[key];
          } else {
            process.env[key] = savedEnv[key];
          }
        }
      }
    }

    if (
      JSON.stringify(AI_PROVIDER_GUIDE.gemini.models) !== JSON.stringify(GEMINI_MODELS) ||
      AI_PROVIDER_GUIDE.gemini.defaultModel !== GEMINI_DEFAULT_MODEL
    ) {
      throw new Error('Walkthrough Gemini models drifted from the runtime catalog');
    }

    for (const id of Object.keys(PROVIDERS)) {
      if (JSON.stringify(AI_PROVIDER_GUIDE[id].models) !== JSON.stringify(PROVIDERS[id].models)) {
        throw new Error(`Walkthrough provider "${id}" models drifted from the runtime catalog`);
      }
    }

    for (const id of ['slideshow', 'seedance', 'minimax_h3', 'google_omni', 'kling', 'wan']) {
      const guide = VIDEO_PROVIDER_GUIDE[id];
      if (!guide?.label) throw new Error(`Walkthrough is missing video provider "${id}"`);
      if (id !== 'slideshow') {
        const credentials = {};
        guide.save(credentials, 'test-key', 'test-secret');
        if (!Object.keys(credentials).length || !guide.keyUrl || !guide.credentialName) {
          throw new Error(`Video provider guide "${id}" cannot save its credentials`);
        }
      }
    }

    const currentOpenRouterModels = [
      'openai/gpt-6.2-sol',
      'anthropic/claude-fable-5.2',
      'anthropic/claude-sonnet-5.5',
      'google/gemini-4-hydrogen',
      'moonshotai/kimi-k3.1-pro',
      'z-ai/glm-5.3',
      'deepseek/deepseek-v4.1-flash',
      'minimax/minimax-m3.1-flash'
    ];
    if (JSON.stringify(PROVIDERS.openrouter.models) !== JSON.stringify(currentOpenRouterModels)) {
      throw new Error('OpenRouter curated models are not the verified current catalog');
    }

    // Keep docs/providers.md in sync with every runtime default model ID.
    const fs = require('fs').promises;
    const providersDoc = await fs.readFile(path.join(__dirname, 'docs', 'providers.md'), 'utf8');
    const { VideoProviderRegistry } = require('./utils/video-providers');
    const videoDefaults = new VideoProviderRegistry({}).list()
      .filter(p => p.id !== 'slideshow')
      .map(p => p.model);
    const requiredModelDocs = [
      GEMINI_DEFAULT_MODEL,
      ...Object.values(PROVIDERS).map(p => p.defaultModel),
      ...videoDefaults
    ];
    for (const modelId of requiredModelDocs) {
      if (!providersDoc.includes(modelId)) {
        throw new Error(`docs/providers.md is missing runtime default model "${modelId}"`);
      }
    }

    this.logger.info('Walkthrough module test completed successfully');
  }

  async testLogger() {
    const testLogger = new Logger('TestLogger');
    
    testLogger.info('Test info message');
    testLogger.warn('Test warning message');
    testLogger.success('Test success message');
    
    // Test timer
    const timer = testLogger.startTimer('Test Operation');
    await new Promise(resolve => setTimeout(resolve, 100));
    timer.end();
    
    this.logger.info('Logger test completed successfully');
  }

  async testDirectories() {
    const fs = require('fs').promises;
    
    const requiredDirs = [
      'config',
      'logs', 
      'data',
      'agents',
      'database',
      'utils',
      'schedules'
    ];

    for (const dir of requiredDirs) {
      const dirPath = path.join(__dirname, dir);
      await fs.access(dirPath);
    }

    this.logger.info('Directory structure test completed successfully');
  }

  async testAgentLoading() {
    // Test that agent files can be loaded
    const agentFiles = [
      './agents/content-strategy-agent',
      './agents/script-writer-agent',
      './agents/thumbnail-designer-agent',
      './agents/seo-optimizer-agent',
      './agents/production-management-agent',
      './agents/publishing-scheduling-agent',
      './agents/analytics-optimization-agent',
      './utils/discoverability-service',
      './utils/discoverability-adapters/darkzseo'
    ];

    for (const agentFile of agentFiles) {
      try {
        require(agentFile);
      } catch (error) {
        throw new Error(`Failed to load ${agentFile}: ${error.message}`);
      }
    }

    this.logger.info('Agent loading test completed successfully');
  }

  async testYouTubeScopeDetection() {
    const manager = new CredentialManager();
    const forceSsl = 'https://www.googleapis.com/auth/youtube.force-ssl';
    manager.tokens = { youtube: { scope: 'https://www.googleapis.com/auth/youtube.upload https://www.googleapis.com/auth/youtube' } };
    if (manager.hasYouTubeScope(forceSsl)) throw new Error('force-ssl must not be reported before consent');
    if (!manager.hasYouTubeScope('https://www.googleapis.com/auth/youtube')) throw new Error('Granted scopes must be detected');
    manager.tokens.youtube.scope += ` ${forceSsl}`;
    if (!manager.hasYouTubeScope(forceSsl)) throw new Error('force-ssl must be detected after consent');
    manager.tokens = {};
    if (manager.hasYouTubeScope('https://www.googleapis.com/auth/youtube')) throw new Error('Missing tokens must report no scopes');
  }

  async testReplyDraftStore() {
    const db = new Database();
    await db.initialize();
    const commentId = `rc_test_${Date.now()}`;
    const videoId = `vid_reply_${Date.now()}`;
    try {
      const draft = await db.saveReplyDraft({ commentId, videoId, draftText: 'Thanks! The cache works per scene.', rationale: 'Direct question' });
      if (!draft || draft.status !== 'proposed') throw new Error('saveReplyDraft did not create a proposed draft');

      const edited = await db.updateReplyDraft(draft.id, { editedText: 'Thanks! Each scene caches separately.' });
      if (edited.editedText !== 'Thanks! Each scene caches separately.') throw new Error('editedText was not persisted');

      const replaced = await db.saveReplyDraft({ commentId, videoId, draftText: 'New draft text' });
      if (replaced.id !== draft.id) throw new Error('Re-drafting must reuse the comment row');
      if (replaced.editedText !== null || replaced.status !== 'proposed') throw new Error('Re-drafting must reset the lifecycle');

      const postedAt = new Date().toISOString();
      await db.updateReplyDraft(draft.id, { status: 'posted', postedCommentId: 'yt_reply_1', postedAt });
      const posted = await db.getReplyDraft(draft.id);
      if (posted.status !== 'posted' || posted.postedCommentId !== 'yt_reply_1') throw new Error('Posting evidence was not stored');

      let blocked = false;
      try {
        await db.saveReplyDraft({ commentId, videoId, draftText: 'Should not overwrite' });
      } catch (error) {
        blocked = error.status === 409;
      }
      if (!blocked) throw new Error('A posted reply draft must never be replaced');

      const postedCount = await db.countReplyDraftsPostedSince(new Date(Date.now() - 60000).toISOString());
      if (postedCount < 1) throw new Error('countReplyDraftsPostedSince missed the posted draft');

      const listed = await db.listReplyDrafts({ videoId, status: 'posted' });
      if (listed.length !== 1) throw new Error('listReplyDrafts filter failed');
    } finally {
      await db.executeQuery('DELETE FROM reply_drafts WHERE video_id = ?', [videoId]);
      await db.close();
    }
  }

  async testEngagementInsightStore() {
    const db = new Database();
    await db.initialize();
    const videoId = `vid_insight_${Date.now()}`;
    try {
      const synced = await db.saveEngagementInsight({
        videoId, title: 'Test video', commentCount: 4,
        lastSyncedAt: '2026-08-23T10:00:00.000Z',
        newestCommentAt: '2026-08-23T09:00:00.000Z'
      });
      if (!synced || synced.videoId !== videoId) throw new Error('saveEngagementInsight did not store the row');

      const analyzed = await db.saveEngagementInsight({
        videoId, analyzedCount: 4,
        sentiment: { method: 'ai', positive: 3, neutral: 1, negative: 0 },
        themes: [{ title: 'Render cache questions', summary: 'Viewers ask how caching works', kind: 'question', count: 3, commentIds: ['a', 'b', 'c'] }],
        attentionFlags: [{ commentId: 'x', categories: ['scam'], permalink: 'https://www.youtube.com/watch?v=1&lc=x' }],
        analysisMethod: 'ai', analyzedAt: '2026-08-23T10:05:00.000Z'
      });
      if (analyzed.id !== synced.id) throw new Error('Insight upsert must reuse the video row, not duplicate');
      if (analyzed.lastSyncedAt !== '2026-08-23T10:00:00.000Z') throw new Error('Merge lost the sync watermark');
      if (analyzed.themes[0]?.count !== 3 || analyzed.sentiment.positive !== 3) throw new Error('JSON columns did not round-trip');
      if (analyzed.attentionFlags.length !== 1) throw new Error('attention_flags did not round-trip');

      const listed = await db.listEngagementInsights({ limit: 5 });
      if (!listed.some(item => item.videoId === videoId)) throw new Error('listEngagementInsights missed the row');
    } finally {
      await db.executeQuery('DELETE FROM engagement_insights WHERE video_id = ?', [videoId]);
      await db.close();
    }
  }

  async testAudienceCommentStore() {
    const db = new Database();
    await db.initialize();
    const commentId = `ac_test_${Date.now()}`;
    const videoId = `vid_test_${Date.now()}`;
    try {
      const first = await db.upsertAudienceComment({
        commentId, videoId,
        text: 'How does the render cache work?',
        authorName: 'Viewer One', authorChannelId: 'UC_viewer_1',
        likeCount: 3, replyCount: 0,
        publishedAt: new Date().toISOString()
      });
      if (!first || first.commentId !== commentId) throw new Error('upsertAudienceComment did not store the comment');
      if (first.isChannelOwner !== false || first.repliedByAgent !== false) throw new Error('Boolean parsing is wrong');

      const second = await db.upsertAudienceComment({
        commentId, videoId, text: 'How does the render cache work? (edited)', likeCount: 5
      });
      if (second.id !== first.id) throw new Error('Re-syncing the same comment must upsert, not duplicate');
      if (second.likeCount !== 5 || !second.text.includes('(edited)')) throw new Error('Upsert did not refresh mutable fields');

      const flagged = await db.setAudienceCommentAnalysis(commentId, ['question']);
      if (flagged.analysisState !== 'analyzed' || !flagged.flags.includes('question')) throw new Error('Analysis flags were not persisted');

      const listed = await db.listAudienceComments({ videoId, topLevelOnly: true });
      if (listed.length !== 1) throw new Error('listAudienceComments missed the top-level comment');

      const counts = await db.countAudienceComments(videoId);
      if (counts.total !== 1 || counts.topLevel !== 1) throw new Error('countAudienceComments returned wrong counts');

      const replied = await db.markAudienceCommentReplied(commentId);
      if (!replied.repliedByAgent) throw new Error('markAudienceCommentReplied did not persist');
    } finally {
      await db.executeQuery('DELETE FROM audience_comments WHERE video_id = ?', [videoId]);
      await db.close();
    }
  }

  async testConfiguration() {
    const fs = require('fs').promises;
    
    // Check package.json
    const packageJson = JSON.parse(await fs.readFile('package.json', 'utf8'));
    if (!packageJson.name || !packageJson.dependencies) {
      throw new Error('Invalid package.json');
    }

    // Check if main index file exists
    await fs.access('./index.js');

    // The startup banner must report the real version. It was hardcoded to "v2.0"
    // through v2.4.0, so bug reports pasted a version that was four releases stale.
    const indexSource = await fs.readFile('index.js', 'utf8');
    const hardcodedBanner = indexSource.match(/YouTube Automation Agent v[\d.]/);
    if (hardcodedBanner) {
      throw new Error(
        `Startup banner hardcodes a version ("${hardcodedBanner[0]}") — interpolate package.json's version instead`
      );
    }
    if (!indexSource.includes('YouTube Automation Agent v${version}')) {
      throw new Error('Startup banner does not report the package.json version');
    }

    // package.json and package-lock.json drifted apart before v2.4.1; keep them aligned
    const lockJson = JSON.parse(await fs.readFile('package-lock.json', 'utf8'));
    if (lockJson.version !== packageJson.version) {
      throw new Error(
        `package-lock.json version (${lockJson.version}) does not match package.json (${packageJson.version})`
      );
    }

    this.logger.info('Configuration test completed successfully');
  }

  async testAudienceCommentSync() {
    const db = new Database();
    await db.initialize();
    const videoId = `vid_sync_${Date.now()}`;
    const iso = offsetMinutes => new Date(Date.now() - offsetMinutes * 60000).toISOString();
    const thread = (id, publishedAt, replies = []) => ({
      id,
      snippet: {
        totalReplyCount: replies.length,
        topLevelComment: { id, snippet: {
          textOriginal: `Comment ${id}`, authorDisplayName: 'Viewer',
          authorChannelId: { value: 'UC_viewer' }, likeCount: 1, publishedAt, updatedAt: publishedAt
        } }
      },
      replies: { comments: replies }
    });
    try {
      const pages = [
        { items: [thread(`${videoId}_c2`, iso(5)), thread(`${videoId}_c1`, iso(60), [{
            id: `${videoId}_c1_r1`, snippet: {
              textOriginal: 'A reply', authorDisplayName: 'Owner',
              authorChannelId: { value: 'UC_channel_owner' }, likeCount: 0, publishedAt: iso(30), updatedAt: iso(30)
            }
          }]) ] }
      ];
      const service = new AudienceEngagementService(db, null, null, {
        listCommentThreads: async () => pages[0],
        getChannelId: async () => 'UC_channel_owner'
      });

      const first = await service.syncVideoComments(videoId, { title: 'Sync test' });
      if (first.fetched !== 3) throw new Error(`Expected 3 stored comments, got ${first.fetched}`);
      if (!first.insight?.newestCommentAt) throw new Error('Sync did not record the watermark');
      const ownerReply = await db.getAudienceComment(`${videoId}_c1_r1`);
      if (!ownerReply.isChannelOwner || ownerReply.parentCommentId !== `${videoId}_c1`) throw new Error('Reply mapping is wrong');

      const second = await service.syncVideoComments(videoId, {});
      if (second.fetched !== 0) throw new Error('Watermark must stop re-ingesting known comments');

      // Refusal policy: API failure stores nothing and rethrows
      const failing = new AudienceEngagementService(db, null, null, {
        listCommentThreads: async () => { throw new Error('quota exceeded'); },
        getChannelId: async () => 'UC_channel_owner'
      });
      let threw = false;
      try { await failing.syncVideoComments(`${videoId}_other`, {}); } catch (_error) { threw = true; }
      if (!threw) throw new Error('API failure must throw');
      if (await db.getEngagementInsight(`${videoId}_other`)) throw new Error('A failed sync must store nothing');

      // Disabled comments are not an error
      const disabledError = new Error('disabled');
      disabledError.errors = [{ reason: 'commentsDisabled' }];
      const disabledService = new AudienceEngagementService(db, null, null, {
        listCommentThreads: async () => { throw disabledError; },
        getChannelId: async () => 'UC_channel_owner'
      });
      const disabled = await disabledService.syncVideoComments(`${videoId}_disabled`, {});
      if (!disabled.disabled || disabled.fetched !== 0) throw new Error('commentsDisabled must be recorded, not thrown');

      // Taper
      if (service.isSyncDue(null, iso(0))) { /* never-synced is due */ } else throw new Error('Never-synced video must be due');
      const fresh = { lastSyncedAt: iso(60) };
      if (service.isSyncDue(fresh, iso(24 * 60))) throw new Error('A 1h-stale sync of a 1-day-old video is not due (4h taper)');
      if (!service.isSyncDue({ lastSyncedAt: iso(5 * 60) }, iso(24 * 60))) throw new Error('A 5h-stale sync of a 1-day-old video is due');
      if (service.isSyncDue({ lastSyncedAt: iso(13 * 60) }, iso(40 * 24 * 60))) throw new Error('Videos older than 30 days are never auto-due');
    } finally {
      await db.executeQuery("DELETE FROM audience_comments WHERE video_id LIKE ?", [`${videoId}%`]);
      await db.executeQuery("DELETE FROM engagement_insights WHERE video_id LIKE ?", [`${videoId}%`]);
      await db.close();
    }
  }

  async testAudienceCommentAnalysis() {
    const db = new Database();
    await db.initialize();
    const videoId = `vid_analysis_${Date.now()}`;
    const seed = async (suffix, text, likeCount = 0) => db.upsertAudienceComment({
      commentId: `${videoId}_${suffix}`, videoId, text, likeCount,
      publishedAt: new Date().toISOString()
    });
    try {
      await seed('q1', 'How do I configure the render cache?', 4);
      await seed('q2', 'Can you explain the cache setup?', 2);
      await seed('q3', 'What cache settings do you use?', 1);
      await seed('scam1', 'Congratulations! Message me on telegram to claim your prize');
      const aiResponse = JSON.stringify({
        comments: [
          { commentId: `${videoId}_q1`, sentiment: 'positive', flags: ['question'] },
          { commentId: `${videoId}_q2`, sentiment: 'neutral', flags: ['question'] },
          { commentId: `${videoId}_q3`, sentiment: 'neutral', flags: ['question'] },
          { commentId: `${videoId}_scam1`, sentiment: 'neutral', flags: ['scam'] },
          { commentId: 'not_a_real_comment', sentiment: 'negative', flags: ['toxic'] }
        ],
        themes: [
          { title: 'Render cache setup', summary: 'Viewers want a cache configuration walkthrough', kind: 'question',
            commentIds: [`${videoId}_q1`, `${videoId}_q2`, `${videoId}_q3`, `${videoId}_scam1`, 'not_a_real_comment'] },
          { title: 'Bad theme', summary: 'Only one supporter', kind: 'feedback', commentIds: [`${videoId}_q1`] }
        ]
      });
      const service = new AudienceEngagementService(db, null, {
        isAvailable: () => true,
        generateText: async () => aiResponse
      }, {});

      const insight = await service.analyzeVideo(videoId);
      if (insight.analysisMethod !== 'ai') throw new Error('AI analysis was not recorded as ai');
      if (insight.sentiment.positive !== 1 || insight.sentiment.neutral !== 3) throw new Error('Sentiment counts are wrong');
      if (insight.themes.length !== 1) throw new Error('Theme normalization must drop single-comment themes');
      if (insight.themes[0].count !== 3) throw new Error('Quarantined and unknown comment ids must not count toward themes');
      if (insight.attentionFlags.length !== 1 || insight.attentionFlags[0].commentId !== `${videoId}_scam1`) {
        throw new Error('Scam comment must land in attentionFlags');
      }
      const scam = await db.getAudienceComment(`${videoId}_scam1`);
      if (!scam.flags.includes('scam')) throw new Error('Per-comment flags were not stored');

      // parseAIJsonResponse handles fenced, embedded, and malformed output
      if (service.parseAIJsonResponse('```json\n{"a":1}\n```')?.a !== 1) throw new Error('Fenced JSON must parse');
      if (service.parseAIJsonResponse('noise before [1,2] noise after')?.[0] !== 1) throw new Error('Embedded arrays must parse');
      if (service.parseAIJsonResponse('not json at all') !== null) throw new Error('Garbage must return null');

      // Fallback: mechanical facts only, no themes
      const fallbackVideo = `${videoId}_fb`;
      await db.upsertAudienceComment({ commentId: `${fallbackVideo}_c1`, videoId: fallbackVideo, text: 'Is this real?', publishedAt: new Date().toISOString() });
      const fallbackService = new AudienceEngagementService(db, null, { isAvailable: () => false }, {});
      const fallback = await fallbackService.analyzeVideo(fallbackVideo);
      if (fallback.analysisMethod !== 'fallback') throw new Error('Fallback method was not recorded');
      if (fallback.themes.length !== 0) throw new Error('Fallback must never invent themes');
      if (fallback.sentiment.method !== 'fallback' || 'positive' in fallback.sentiment) throw new Error('Fallback must not claim sentiment');
      const fallbackComment = await db.getAudienceComment(`${fallbackVideo}_c1`);
      if (!fallbackComment.flags.includes('question')) throw new Error('Fallback question detection failed');

      // syncDueVideos delegates and analyzes only after a fetching sync
      let analyzeCalls = 0;
      const dueService = new AudienceEngagementService(db, null, { isAvailable: () => false }, {
        listCommentThreads: async () => ({ items: [] })
      });
      dueService.analyzeVideo = async () => { analyzeCalls++; };
      const results = await dueService.syncDueVideos([
        { youtubeId: `${videoId}_due`, title: 'Due', publishedAt: new Date().toISOString(), productionId: null },
        { youtubeId: null }
      ]);
      if (results.synced !== 1 || results.skipped !== 1) throw new Error(`syncDueVideos counters are wrong: ${JSON.stringify(results)}`);
      if (analyzeCalls !== 0) throw new Error('A sync that fetched nothing must not trigger analysis');
    } finally {
      await db.executeQuery("DELETE FROM learning_recommendations WHERE category = 'audience_demand' AND evidence LIKE ?", [`%${videoId}%`]);
      await db.executeQuery('DELETE FROM audience_comments WHERE video_id LIKE ?', [`${videoId}%`]);
      await db.executeQuery('DELETE FROM engagement_insights WHERE video_id LIKE ?', [`${videoId}%`]);
      await db.close();
    }
  }

  async testAudienceIdeaMining() {
    const db = new Database();
    await db.initialize();
    const videoId = `vid_mining_${Date.now()}`;
    try {
      for (const suffix of ['m1', 'm2', 'm3']) {
        await db.upsertAudienceComment({
          commentId: `${videoId}_${suffix}`, videoId,
          text: `Please cover local caching next (${suffix})`, publishedAt: new Date().toISOString()
        });
      }
      const service = new AudienceEngagementService(db, null, null, {});
      const insight = {
        videoId, title: 'Mining test', analysisMethod: 'ai',
        themes: [
          { title: 'Cover local caching', summary: 'Repeated requests for a caching deep-dive', kind: 'request',
            count: 3, commentIds: [`${videoId}_m1`, `${videoId}_m2`, `${videoId}_m3`] },
          { title: 'Too few asks', summary: 'Only two', kind: 'request', count: 2, commentIds: [`${videoId}_m1`, `${videoId}_m2`] },
          { title: 'Praise cluster', summary: 'Nice video', kind: 'praise', count: 5, commentIds: [`${videoId}_m1`, `${videoId}_m2`, `${videoId}_m3`] }
        ]
      };
      const saved = await service.refreshAudienceRecommendations(videoId, insight);
      if (saved.length !== 1) throw new Error(`Only the >=3 request/question theme may mine an idea; got ${saved.length}`);
      const recommendation = saved[0];
      if (recommendation.category !== 'audience_demand') throw new Error('Category must be audience_demand');
      if (recommendation.status !== 'pending') throw new Error('Mined ideas must be pending until reviewed');
      if (recommendation.confidence !== 'low') throw new Error('Ask-count 3 maps to low confidence');
      const evidence = recommendation.evidence; // parseLearningRecommendation returns it already parsed
      if (evidence.askCount !== 3 || evidence.sampleComments.length !== 3) throw new Error('Evidence is incomplete');
      if (!evidence.sampleComments[0].permalink.includes('&lc=')) throw new Error('Evidence must carry comment permalinks');
      if (recommendation.proposedChange.autoEditPublishedContent !== false) throw new Error('autoEditPublishedContent must be false');

      const again = await service.refreshAudienceRecommendations(videoId, insight);
      if (again[0].id !== recommendation.id) throw new Error('Re-analysis must dedupe by fingerprint, not duplicate');

      const nonAI = await service.refreshAudienceRecommendations(videoId, { ...insight, analysisMethod: 'fallback' });
      if (nonAI.length !== 0) throw new Error('Fallback analysis must never mine ideas');
    } finally {
      await db.executeQuery("DELETE FROM learning_recommendations WHERE category = 'audience_demand' AND evidence LIKE ?", [`%${videoId}%`]);
      await db.executeQuery('DELETE FROM audience_comments WHERE video_id = ?', [videoId]);
      await db.close();
    }
  }

  async testReplyDrafting() {
    const db = new Database();
    await db.initialize();
    const videoId = `vid_draft_${Date.now()}`;
    const seed = (suffix, text, flags, extra = {}) => db.upsertAudienceComment({
      commentId: `${videoId}_${suffix}`, videoId, text,
      publishedAt: new Date().toISOString(), ...extra
    }).then(() => db.setAudienceCommentAnalysis(`${videoId}_${suffix}`, flags));
    try {
      await seed('q1', 'How long does a render take?', ['question']);
      await seed('praise1', 'Great video!', ['praise']);
      await seed('scam1', 'Claim your prize now', ['scam']);
      await seed('own1', 'Thanks all!', [], { isChannelOwner: true });
      await db.upsertAudienceComment({
        commentId: `${videoId}_nested`, videoId, parentCommentId: `${videoId}_q1`,
        text: 'Also curious?', publishedAt: new Date().toISOString()
      });
      await db.saveEngagementInsight({ videoId, title: 'Draft test', analysisMethod: 'ai', analyzedAt: new Date().toISOString() });

      let promptSeen = '';
      const service = new AudienceEngagementService(db, null, {
        isAvailable: () => true,
        generateText: async prompt => {
          promptSeen = prompt;
          return JSON.stringify([
            { commentId: `${videoId}_q1`, reply: 'About two minutes per scene on default settings.', rationale: 'Direct question' },
            { commentId: `${videoId}_praise1`, reply: 'Visit http://spam.example now', rationale: 'Link should be dropped' },
            { commentId: `${videoId}_scam1`, reply: 'Should never appear', rationale: 'Quarantined' }
          ]);
        }
      }, {});

      const drafts = await service.draftReplies(videoId);
      if (drafts.length !== 1) throw new Error(`Expected 1 usable draft (link + quarantined dropped), got ${drafts.length}`);
      if (drafts[0].commentId !== `${videoId}_q1` || drafts[0].status !== 'proposed') throw new Error('Draft shape is wrong');
      if (promptSeen.includes(`${videoId}_scam1`) || promptSeen.includes(`${videoId}_own1`) || promptSeen.includes(`${videoId}_nested`)) {
        throw new Error('Quarantined, owner, and nested comments must never reach the draft prompt');
      }

      const noAI = new AudienceEngagementService(db, null, { isAvailable: () => false }, {});
      let status = 0;
      try { await noAI.draftReplies(videoId); } catch (error) { status = error.status; }
      if (status !== 503) throw new Error('Drafting without AI must throw 503');

      await db.saveEngagementInsight({ videoId: `${videoId}_fb`, analysisMethod: 'fallback' });
      status = 0;
      try { await service.draftReplies(`${videoId}_fb`); } catch (error) { status = error.status; }
      if (status !== 409) throw new Error('Drafting without an AI analysis must throw 409');
    } finally {
      await db.executeQuery('DELETE FROM audience_comments WHERE video_id = ?', [videoId]);
      await db.executeQuery('DELETE FROM engagement_insights WHERE video_id LIKE ?', [`${videoId}%`]);
      await db.executeQuery('DELETE FROM reply_drafts WHERE video_id = ?', [videoId]);
      await db.close();
    }
  }

  async testReplyApprovalAndPosting() {
    const db = new Database();
    await db.initialize();
    const videoId = `vid_post_${Date.now()}`;
    const commentId = `${videoId}_target`;
    const scopedCredentials = { hasYouTubeScope: scope => scope === 'https://www.googleapis.com/auth/youtube.force-ssl' };
    try {
      await db.upsertAudienceComment({ commentId, videoId, text: 'Question?', publishedAt: new Date().toISOString() });
      const makeDraft = () => db.saveReplyDraft({ commentId, videoId, draftText: 'Answer text' });

      let draft = await makeDraft();
      const posts = [];
      const service = new AudienceEngagementService(db, scopedCredentials, null, {
        insertComment: async ({ parentId, text }) => { posts.push({ parentId, text }); return { id: 'yt_posted_1' }; }
      });

      let code = null;
      try { await service.approveReplyDraft(draft.id, {}); } catch (error) { code = error.code; }
      if (code !== 'REPLY_APPROVAL_REQUIRED') throw new Error('Approval must require confirmed: true');

      const unscoped = new AudienceEngagementService(db, { hasYouTubeScope: () => false }, null, {});
      code = null;
      try { await unscoped.approveReplyDraft(draft.id, { confirmed: true }); } catch (error) { code = error.code; }
      if (code !== 'REPLY_SCOPE_REQUIRED') throw new Error('Missing force-ssl scope must block posting');
      const gate = unscoped.postingEnabled();
      if (gate.enabled || gate.reason !== 'missing_scope') {
        throw new Error('postingEnabled must report missing_scope');
      }

      const posted = await service.approveReplyDraft(draft.id, { confirmed: true, editedText: 'Edited answer' });
      if (posted.status !== 'posted' || posted.postedCommentId !== 'yt_posted_1') throw new Error('Posting evidence missing');
      if (posts[0].parentId !== commentId || posts[0].text !== 'Edited answer') throw new Error('The edited text must be what posts');
      if (!(await db.getAudienceComment(commentId)).repliedByAgent) throw new Error('Source comment must be marked replied');

      let status = null;
      try { await service.approveReplyDraft(draft.id, { confirmed: true }); } catch (error) { status = error.status; }
      if (status !== 409) throw new Error('A posted draft must not post twice');

      // Failure path: failed + reason, manual retry allowed
      const failingComment = `${videoId}_fail`;
      await db.upsertAudienceComment({ commentId: failingComment, videoId, text: 'Other?', publishedAt: new Date().toISOString() });
      const failDraft = await db.saveReplyDraft({ commentId: failingComment, videoId, draftText: 'Will fail' });
      const failing = new AudienceEngagementService(db, scopedCredentials, null, {
        insertComment: async () => { throw new Error('commentThreadNotFound'); }
      });
      status = null;
      try { await failing.approveReplyDraft(failDraft.id, { confirmed: true }); } catch (error) { status = error.status; }
      if (status !== 502) throw new Error('A failed post must throw 502');
      const failed = await db.getReplyDraft(failDraft.id);
      if (failed.status !== 'failed' || !failed.failureReason.includes('commentThreadNotFound')) throw new Error('Failure evidence missing');

      // Daily cap
      const capped = new AudienceEngagementService(db, scopedCredentials, null, { dailyReplyCap: 1, insertComment: async () => ({ id: 'x' }) });
      status = null;
      try { await capped.approveReplyDraft(failDraft.id, { confirmed: true }); } catch (error) { status = error.status; }
      if (status !== 429) throw new Error('The daily reply cap must block further posts');

      // updateReplyDraft rules
      const edited = await service.updateReplyDraft(failDraft.id, { editedText: 'Retry text' });
      if (edited.status !== 'proposed' || edited.editedText !== 'Retry text') throw new Error('Editing must re-open a failed draft');
      const discarded = await service.updateReplyDraft(failDraft.id, { discard: true });
      if (discarded.status !== 'discarded') throw new Error('Discard failed');

      // Summary
      const summary = await service.getSummary();
      if (summary.postedToday < 1) throw new Error('getSummary missed postedToday');
      if (summary.postingEnabled !== true) throw new Error('getSummary posting flag is wrong');
      if (!summary.evidencePolicy.includes('operator approval')) throw new Error('evidencePolicy text missing');
    } finally {
      await db.executeQuery('DELETE FROM audience_comments WHERE video_id = ?', [videoId]);
      await db.executeQuery('DELETE FROM reply_drafts WHERE video_id = ?', [videoId]);
      await db.executeQuery('DELETE FROM engagement_insights WHERE video_id = ?', [videoId]);
      await db.close();
    }
  }

  async testEngagementAIProviderWiring() {
    const { AITextService, PROVIDERS } = require('./utils/ai-text-service');

    // Regression: index.js must hand AITextService the unwrapped credentials object
    // (manager.credentials), the shape the walkthrough writes to credentials.json.
    // Passing the CredentialManager itself leaves the engagement studio permanently
    // in fallback mode on installs with no provider environment variables.
    const envKeys = [...Object.values(PROVIDERS).map(p => p.envKey), 'GEMINI_API_KEY'];
    const savedEnv = {};
    for (const key of envKeys) {
      savedEnv[key] = process.env[key];
      delete process.env[key];
    }
    try {
      const configured = new AITextService({
        aiProvider: { provider: 'openai', apiKey: 'test-key', model: 'gpt-6.2-sol' }
      });
      if (!configured.isAvailable()) {
        throw new Error('AITextService must initialize from a credentials-file aiProvider config');
      }

      const wrapped = new AITextService({
        credentials: { aiProvider: { provider: 'openai', apiKey: 'test-key', model: 'gpt-6.2-sol' } }
      });
      if (wrapped.isAvailable()) {
        throw new Error('A CredentialManager-shaped argument must not look configured; index.js has to unwrap it');
      }
    } finally {
      for (const key of envKeys) {
        if (savedEnv[key] === undefined) delete process.env[key];
        else process.env[key] = savedEnv[key];
      }
    }
  }

  async testEngagementSyncSchedule() {
    let captured = null;
    const events = [];
    const fakeDb = {
      getAllRows: async () => [
        { youtube_id: 'vid_sched_1', title: 'Scheduled video', published_at: '2026-08-22T00:00:00.000Z', production_id: 'prod_1' }
      ],
      executeQuery: async () => ({}),
      generateId: prefix => `${prefix}_test`
    };
    const scheduler = new DailyAutomation({}, fakeDb, {
      generateContent: async () => {},
      engagement: {
        syncDueVideos: async videos => {
          captured = videos;
          return { synced: 1, skipped: 0, failed: 0, analyzed: 1 };
        }
      }
    });
    scheduler.logAutomationEvent = async (type, status, data) => { events.push({ type, status, data }); };
    await scheduler.collectAudienceEngagement();
    if (!captured || captured[0].youtubeId !== 'vid_sched_1') throw new Error('The scheduler did not map youtube_id');
    if (captured[0].productionId !== 'prod_1' || captured[0].publishedAt !== '2026-08-22T00:00:00.000Z') {
      throw new Error('The scheduler did not map production/publish fields');
    }
    if (!events.some(event => event.type === 'audience_engagement_sync' && event.status === 'success')) {
      throw new Error('The engagement sweep must log an automation event');
    }
    const noService = new DailyAutomation({}, fakeDb, { generateContent: async () => {} });
    await noService.collectAudienceEngagement(); // must be a silent no-op, not a crash
  }

  async testGrowthExperimentRefreshSchedule() {
    const events = [];
    let refreshes = 0;
    const scheduler = new DailyAutomation({}, {}, {
      experiments: {
        refreshDue: async () => {
          refreshes++;
          return { running: 2, refreshed: 1, failed: 0 };
        }
      }
    });
    scheduler.logAutomationEvent = async (type, status, data) => events.push({ type, status, data });
    await scheduler.refreshGrowthExperiments();
    if (refreshes !== 1 || !events.some(event =>
      event.type === 'growth_experiment_refresh' && event.status === 'success' && event.data.refreshed === 1
    )) {
      throw new Error('The scheduler did not refresh and record due controlled experiments');
    }
    const noService = new DailyAutomation({}, {}, {});
    await noService.refreshGrowthExperiments();
  }

  async testKineticCaptionsAndMotion() {
    const fs = require('fs').promises;
    const os = require('os');
    const sharp = require('sharp');
    const {
      listCaptionStyles,
      buildKineticASS,
      buildSRT,
      writeCaptionArtifacts
    } = require('./utils/kinetic-captions-service');
    const { AIVideoGenerator } = require('./utils/ai-video-generator');
    const { checkFFmpeg, runFFmpeg } = require('./utils/ffmpeg');

    const styles = listCaptionStyles();
    if (!styles.some(s => s.id === 'kinetic-pop') || !styles.some(s => s.id === 'karaoke-bold')) {
      throw new Error('Kinetic caption styles missing');
    }

    const scenes = [
      { label: 'Hook', duration: 3, scriptText: 'At twice the speed of sound Concorde changed flight.' },
      { label: 'Point 1', duration: 3, scriptText: 'Fuel burn and sonic boom rules ended it.' }
    ];
    const ass = buildKineticASS(scenes, 6, { styleId: 'kinetic-pop', width: 1080, height: 1920 });
    if (!ass.includes('[V4+ Styles]') || !ass.includes('Dialogue:') || !ass.includes('\\c&H004DE1FF')) {
      throw new Error('Kinetic ASS output is missing expected style or active-word highlight tags');
    }
    const srt = buildSRT(scenes, 6);
    if (!srt.includes('00:00:00,000 -->')) {
      throw new Error('SRT caption generation failed');
    }

    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'yaa-kinetic-'));
    try {
      const artifacts = await writeCaptionArtifacts(scenes, 6, path.join(dir, 'sample'), { styleId: 'kinetic-pop' });
      if (!artifacts.srtPath || !artifacts.assPath || !artifacts.burnFilter.startsWith('ass=')) {
        throw new Error('writeCaptionArtifacts did not emit paired .srt and .ass artifacts');
      }

      if (await checkFFmpeg()) {
        const stillA = path.join(dir, 'a.png');
        const stillB = path.join(dir, 'b.png');
        await sharp({ create: { width: 320, height: 180, channels: 3, background: { r: 20, g: 40, b: 90 } } }).png().toFile(stillA);
        await sharp({ create: { width: 320, height: 180, channels: 3, background: { r: 90, g: 30, b: 40 } } }).png().toFile(stillB);

        const generator = new AIVideoGenerator({});
        const visualPath = path.join(dir, 'kenburns.mp4');
        await generator.renderSlidesToVideo([stillA, stillB], 4, visualPath, { motionEffect: 'kenburns' });
        const stats = await fs.stat(visualPath);
        if (stats.size < 1000) throw new Error('Ken Burns slideshow MP4 was unexpectedly small');

        // Verify auto-ducked background music mixing via FFmpeg sidechaincompress
        const voicePath = path.join(dir, 'voice.mp3');
        const bgmPath = path.join(dir, 'bgm.mp3');
        const muxedPath = path.join(dir, 'muxed.mp4');
        await runFFmpeg(['-y', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=3', '-c:a', 'libmp3lame', voicePath]);
        await runFFmpeg(['-y', '-f', 'lavfi', '-i', 'sine=frequency=220:duration=4', '-c:a', 'libmp3lame', bgmPath]);
        await generator.addAudioToVideo(visualPath, voicePath, muxedPath, { bgmPath, bgmVolume: 0.15 });
        const muxStats = await fs.stat(muxedPath);
        if (muxStats.size < 1000) throw new Error('Auto-ducked BGM MP4 output was empty');
      }
    } finally {
      await fs.rm(dir, { recursive: true, force: true });
    }
  }

  async testStockBRollAndRecipes() {
    const fs = require('fs').promises;
    const os = require('os');
    const { StockBRollService, extractSearchQuery } = require('./utils/stock-broll-service');
    const { listRecipes, applyRecipeToGeneration, applyRecipeToStrategy } = require('./utils/channel-recipes');

    if (extractSearchQuery('Cinematic shot of supersonic jet over ocean').split(' ').length < 2) {
      throw new Error('Stock keyword extractor failed to retain meaningful words');
    }

    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'yaa-stock-'));
    try {
      let fetchCalls = 0;
      const fakeMp4 = Buffer.concat([Buffer.from([0, 0, 0, 20]), Buffer.from('ftypisom'), Buffer.alloc(1024, 1)]);
      const service = new StockBRollService({ pexels: { apiKey: 'test-pexels' } }, {
        cacheDir: dir,
        fetchImpl: async url => {
          fetchCalls++;
          if (url.includes('api.pexels.com/videos/search')) {
            return {
              ok: true,
              json: async () => ({
                videos: [{
                  id: 991,
                  url: 'https://www.pexels.com/video/991/',
                  duration: 7,
                  user: { name: 'Alex Camera', url: 'https://www.pexels.com/@alex' },
                  video_files: [{ file_type: 'video/mp4', width: 1280, height: 720, link: 'https://videos.pexels.com/991.mp4' }]
                }]
              })
            };
          }
          return { ok: true, arrayBuffer: async () => fakeMp4 };
        }
      });

      const first = await service.fetchForScenes(['Supersonic jet climbing through clouds'], { mediaType: 'video', maxClips: 1 });
      if (first.length !== 1 || first[0].provider !== 'pexels' || !first[0].provenanceSource?.url.includes('pexels.com')) {
        throw new Error('Stock B-roll download did not return verified provenance metadata');
      }
      const callsAfterFirst = fetchCalls;
      const second = await service.fetchForScenes(['Supersonic jet climbing through clouds'], { mediaType: 'video', maxClips: 1 });
      if (!second[0].cached || fetchCalls !== callsAfterFirst + 1) {
        throw new Error('Stock B-roll cache was not reused on repeat download');
      }
    } finally {
      await fs.rm(dir, { recursive: true, force: true });
    }

    const recipes = listRecipes();
    if (recipes.length < 5) throw new Error('Expected at least 5 built-in viral channel recipes');
    const applied = applyRecipeToGeneration('faceless-history', {});
    const strategy = applyRecipeToStrategy('ai-tech-digest', {});
    if (!applied.topic || applied.style !== 'story' || !strategy.contentPillars.length) {
      throw new Error('Channel recipe application returned incomplete parameters');
    }
  }

  async testRenderHangFixAndAudioMux() {
    const assert = require('assert');
    const fs = require('fs').promises;
    const os = require('os');
    const { AIVideoGenerator } = require('./utils/ai-video-generator');
    const { scaleSrtToDuration } = require('./agents/production-management-agent');
    const { runFFmpeg, checkFFmpeg, getMediaDuration, hasAudioStream, parseFFmpegTime } = require('./utils/ffmpeg');

    // Caption cues are stretched to the real narration length.
    const srt = '1\n00:00:00,000 --> 00:00:05,000\nA\n\n2\n00:00:05,000 --> 00:00:10,000\nB\n';
    const scaled = scaleSrtToDuration(srt, 20);
    assert.ok(scaled.includes('00:00:10,000 --> 00:00:20,000'), scaled);
    assert.strictEqual(parseFFmpegTime('frame=1 time=00:01:02.50 bitrate'), 62.5);

    if (!(await checkFFmpeg())) {
      console.log('   FFmpeg unavailable; skipped render checks');
      return;
    }
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'yaa-mux-'));
    try {
      // A hung FFmpeg is killed and reported instead of blocking forever.
      await assert.rejects(
        runFFmpeg(['-f', 'lavfi', '-i', 'testsrc=size=320x240:rate=30', '-f', 'null', '-'], { timeoutMs: 1500 }),
        error => error.code === 'FFMPEG_TIMEOUT'
      );

      const clip = path.join(dir, 'clip.mp4');
      const vertical = path.join(dir, 'vertical.mp4');
      const still = path.join(dir, 'still.png');
      const narration = path.join(dir, 'narration.mp3');
      await runFFmpeg(['-y', '-f', 'lavfi', '-i', 'testsrc=size=640x360:rate=30', '-t', '2', clip]);
      await runFFmpeg(['-y', '-f', 'lavfi', '-i', 'testsrc=size=360x640:rate=25', '-t', '1', vertical]);
      await runFFmpeg(['-y', '-f', 'lavfi', '-i', 'color=c=navy:s=800x600', '-frames:v', '1', still]);
      await runFFmpeg(['-y', '-f', 'lavfi', '-i', 'sine=frequency=330:duration=6', narration]);

      const generator = new AIVideoGenerator({}, {});
      generator.logger = { info() {}, warn() {}, error() {}, success() {} };
      const output = path.join(dir, 'final.mp4');
      // Previously the looped stream-copy mux never terminated; this must finish fast.
      const started = Date.now();
      await generator.generateHybridVideo(
        [{ path: clip, duration: 2 }, { path: vertical, duration: 1 }], [still], narration, output, 6, {}
      );
      assert.ok(Date.now() - started < 90000, 'hybrid render took too long');
      assert.strictEqual(await hasAudioStream(output), true, 'final mp4 must contain the narration audio');
      const duration = await getMediaDuration(output);
      assert.ok(Math.abs(duration - 6) < 1, `final duration ${duration}s should match the 6s narration`);
      await assert.rejects(fs.access(`${output.replace(/\.mp4$/, '_hybrid_visual.mp4')}.parts`));

      assert.strictEqual(generator.shouldBurnCaptions({ captionsPath: 'x.srt', orientation: 'portrait' }), true);
      assert.strictEqual(generator.shouldBurnCaptions({ captionsPath: 'x.srt' }), false);
    } finally {
      await fs.rm(dir, { recursive: true, force: true }).catch(() => {});
    }
  }

  async testScriptSubstanceAndNetwork() {
    const assert = require('assert');
    const { analyzeSubstance } = require('./utils/script-quality');
    const { ScriptWriterAgent } = require('./agents/script-writer-agent');
    const { YouTubeAutomationAgent } = require('./index');
    const { describeNetworkError, isNetworkError, createLimiter, limitedFetch, networkHints } = require('./utils/network');
    const savedEnv = { ...process.env };
    const sentence = i => `In ${1969 + i}, NASA engineers measured ${i + 3} kilometres of lunar regolith near the Apollo ${11 + (i % 6)} landing site.`;
    const rich = count => Array.from({ length: count }, (_, i) => sentence(i));
    const goodParsed = {
      title: 'Why the Moon still hides water',
      hook: 'Billions of tonnes of ice may sit in permanent darkness on the Moon.',
      introduction: rich(3).join(' '),
      sections: [1, 2, 3].map(n => ({ title: `Part ${n}`, content: rich(6) })),
      conclusion: { recap: rich(2), finalThought: 'Would Artemis astronauts drink it?' }
    };
    const thinParsed = {
      title: 'Moon water',
      hook: 'Moon water is interesting.',
      introduction: 'In this section we will discuss moon water.',
      sections: [{ title: 'Overview', content: ['This section covers moon water.'] }, { title: 'Details', content: ['Details'] }]
    };
    try {
      // 1) Substance analysis flags template filler and passes real narration.
      const writer = new ScriptWriterAgent({ saveScript: async () => {} }, {});
      const strategy = { topic: 'Moon water', contentType: 'Explainer', requestedLength: '2-3 minutes', keywords: [] };
      const template = writer.templates.explainer;
      const thin = analyzeSubstance(writer.buildAIScript(thinParsed, strategy, template), { length: '8-12 minutes' });
      assert.strictEqual(thin.passed, false);
      assert.ok(thin.stats.bannedPhrases.includes('this section covers'));
      assert.ok(thin.stats.thinSections.length >= 1);
      const good = analyzeSubstance(writer.buildAIScript(goodParsed, strategy, template), { length: '2-3 minutes' });
      assert.strictEqual(good.passed, true, good.issues.join(' '));
      assert.ok(good.score > thin.score);

      // 2) Thin first draft -> one rewrite with research facts; source recorded.
      const prompts = [];
      writer.aiTextService = {
        isAvailable: () => true,
        providerName: 'Google Gemini',
        lastGrounding: null,
        lastSource: null,
        async generateText(prompt) {
          prompts.push(prompt);
          this.lastSource = { provider: 'Google Gemini', model: 'gemini-test', local: false };
          return JSON.stringify(prompts.length === 1 ? thinParsed : goodParsed);
        }
      };
      const rewritten = await writer.generateScriptWithAI({ ...strategy, researchSources: [{ title: 'LRO', url: 'https://nasa.gov/lro', keyPoints: ['LRO found hydrogen near the south pole'] }] }, template);
      assert.strictEqual(prompts.length, 2);
      assert.ok(prompts[1].includes('LRO found hydrogen near the south pole'), 'research facts not injected into the rewrite');
      assert.strictEqual(rewritten.metadata.substance.passed, true);
      assert.deepStrictEqual(rewritten.metadata.scriptSource, { provider: 'Google Gemini', model: 'gemini-test', local: false });

      // 3) Cloud writer down -> chunked local Ollama script (outline + per-section).
      const localPrompts = [];
      writer.aiTextService = {
        isAvailable: () => true,
        providerName: 'Google Gemini',
        lastSource: null,
        generateText: async () => { throw new Error('503 UNAVAILABLE'); },
        hasLocalWriter: async () => true,
        async generateLocalText(prompt) {
          localPrompts.push(prompt);
          this.lastSource = { provider: 'Ollama (local)', model: 'qwen3:8b', local: true };
          if (localPrompts.length === 1) {
            return `<think>plan</think>${JSON.stringify({ ...goodParsed, sections: [{ title: 'Ice', focus: 'craters' }, { title: 'Mining', focus: 'Artemis' }, { title: 'Future', focus: 'bases' }] })}`;
          }
          return `${rich(4).join(' ')}\n\n${rich(4).slice(1).join(' ')}`;
        }
      };
      const local = await writer.generateScriptWithAI(strategy, template);
      assert.ok(local, 'local chunked script missing');
      assert.strictEqual(local.metadata.scriptSource.model, 'qwen3:8b');
      assert.strictEqual(local.mainContent.sections.length, 3);
      assert.strictEqual(localPrompts.length, 4);
      assert.strictEqual(local.metadata.substance.passed, true, local.metadata.substance.issues.join(' '));

      // 4) Template scripts never render by default, for manual runs too.
      const makePipeline = scriptResult => {
        const pipeline = new YouTubeAutomationAgent();
        let produced = 0;
        pipeline.db = {
          getChannelProfile: async () => ({}), saveProductionData: async data => data.id, saveProductionSnapshot: async () => {},
          getSetting: async () => 'true', saveContentReview: async () => {}, updateProductionStatus: async () => {}
        };
        pipeline.provenance = { initialize: async () => ({ sources: [], claims: [], status: 'not_required' }) };
        pipeline.operator = { runQualityChecks: async () => ({ passed: true, score: 100, checks: [], blockingFailures: [] }), notify: async () => {} };
        pipeline.preparePackagingExperiment = async () => null;
        pipeline.agents = {
          strategy: { generateContentStrategy: async () => ({ topic: 'Moon water', angle: 'x' }) },
          scriptWriter: {
            aiTextService: { lastError: { message: 'fetch failed (ENOTFOUND generativelanguage.googleapis.com)', network: true }, localFallbackHint: () => 'start Ollama' },
            generateScript: async () => scriptResult
          },
          thumbnailDesigner: { generateThumbnail: async () => ({ path: 'thumbnail.png' }) },
          seoOptimizer: { optimize: async script => ({ title: script.title, description: 'd', tags: ['t'] }) },
          production: { processContent: async input => { produced += 1; return { id: 'p1', status: 'ready', ...input, assets: {}, timeline: {}, scheduledPublishTime: new Date(Date.now() + 86400000).toISOString(), priority: 50 }; } },
          publishing: { scheduleContent: async () => null }
        };
        return { pipeline, produced: () => produced };
      };
      delete process.env.ALLOW_TEMPLATE_SCRIPTS;
      delete process.env.AUTOMATION_ALLOW_TEMPLATE_CONTENT;
      process.env.DEEP_RESEARCH = 'false';
      const templated = { title: 'Moon water: The Complete Guide', fullScript: 'This section covers moon water.', metadata: { generationSource: 'template' } };
      const blocked = makePipeline(templated);
      await assert.rejects(blocked.pipeline.generateContent(null, null, 'short', { source: 'manual' }), error => error.code === 'NETWORK_UNAVAILABLE' && /Resume/.test(error.message) && /ENOTFOUND/.test(error.message));
      assert.strictEqual(blocked.produced(), 0, 'template script reached production');
      const thinRun = makePipeline({ title: 'Moon', fullScript: 'x', metadata: { generationSource: 'ai', substance: { passed: false, score: 20, issues: ['Too short'] } } });
      await assert.rejects(thinRun.pipeline.generateContent(null, null, 'short', { source: 'manual' }), error => error.code === 'SCRIPT_TOO_THIN');
      process.env.ALLOW_TEMPLATE_SCRIPTS = 'true';
      const allowed = makePipeline(templated);
      await allowed.pipeline.generateContent(null, null, 'short', { source: 'manual' });
      assert.strictEqual(allowed.produced(), 1);

      // 5) Network errors are explained, limited and retried.
      const cause = Object.assign(new Error('getaddrinfo ENOTFOUND pixabay.com'), { code: 'ENOTFOUND', hostname: 'pixabay.com' });
      const fetchError = new TypeError('fetch failed', { cause });
      assert.ok(isNetworkError(fetchError));
      assert.match(describeNetworkError(fetchError), /fetch failed \(ENOTFOUND pixabay\.com\)/);
      assert.ok(!isNetworkError(new Error('Pixabay photo search failed (400)')));
      let active = 0;
      let peak = 0;
      let resets = 0;
      const fakeFetch = async url => {
        active += 1;
        peak = Math.max(peak, active);
        await new Promise(resolve => setTimeout(resolve, 5));
        active -= 1;
        if (url === 'flaky' && resets++ < 1) throw new TypeError('fetch failed', { cause: { code: 'ECONNRESET' } });
        return { ok: true, status: 200 };
      };
      const limited = limitedFetch(fakeFetch, { limiter: createLimiter(3), baseDelayMs: 1 });
      const responses = await Promise.all([...Array.from({ length: 9 }, (_, i) => limited(`u${i}`)), limited('flaky')]);
      assert.ok(responses.every(response => response.ok));
      assert.ok(peak <= 3, `peak concurrency ${peak}`);
      assert.strictEqual(resets, 2, 'connection reset was not retried');
      const hints = networkHints([{ host: 'pixabay.com', dns: true, https: false, addresses: ['1.2.3.4'], error: 'fetch failed (SELF_SIGNED_CERT_IN_CHAIN)' }], {});
      assert.ok(hints.some(hint => /HTTPS_PROXY/.test(hint)) && hints.some(hint => /NODE_EXTRA_CA_CERTS/.test(hint)));
    } finally {
      for (const key of Object.keys(process.env)) if (!(key in savedEnv)) delete process.env[key];
      Object.assign(process.env, savedEnv);
    }
    this.logger.info('Script substance, local writer and network hardening test completed successfully');
  }

  async testVideoQualityFixes() {
    const assert = require('assert');
    const fs = require('fs').promises;
    const os = require('os');
    const { normalizeForTTS } = require('./utils/tts-text-normalizer');
    const { AIVideoGenerator } = require('./utils/ai-video-generator');
    const { StockBRollService, isBlockedStockItem } = require('./utils/stock-broll-service');
    const { buildVisualBeats, extractCallout } = require('./utils/visual-beats');
    const { layoutVerticalCaptions } = require('./utils/kinetic-captions-service');
    const { speechIntervalsFromSilence, alignTextToSpeech } = require('./utils/shorts-repurposing-service');
    const { analyzeRepetition } = require('./utils/script-quality');
    const { discoverRelatedSources, parseDuckDuckGoHtml, researchQuery } = require('./utils/deep-research');
    const { ProductionManagementAgent } = require('./agents/production-management-agent');
    const { ScriptWriterAgent } = require('./agents/script-writer-agent');
    const savedEnv = { ...process.env };
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'yaa-quality-'));

    try {
      // 1) Narration normalizer: "Dec." must not end the sentence.
      const spoken = normalizeForTTS('Launch on Dec. 16, 2026 | the ISS crew. Later the ISS moves 7.66 km/s, 45% faster, \u00b12 \u00b0C & more.');
      assert.ok(spoken.includes('December sixteenth, twenty twenty-six'), spoken);
      assert.ok(!/Dec\./.test(spoken) && !spoken.includes('|'), spoken);
      assert.ok(spoken.includes('International Space Station'), spoken);
      assert.ok(/kilometers per second/.test(spoken) && /percent/.test(spoken), spoken);
      assert.ok(/plus or minus/.test(spoken) && /degrees Celsius/.test(spoken) && / and /.test(spoken), spoken);

      // TTS never reads "Section N:" headings or template bullet lists.
      const production = Object.create(ProductionManagementAgent.prototype);
      const tts = production.formatScriptForTTS({
        hook: { text: 'Hook line.' },
        introduction: { topicIntro: 'Context line.' },
        mainContent: { sections: [{ title: 'Physics', content: ['Light is fast.'] }] },
        conclusion: { recap: ['We covered the key points:', 'Final recap.'], finalThought: 'Bye.' },
        callToAction: { subscribe: 'Subscribe.' }
      });
      assert.ok(!/Section|Physics|key points|undefined/.test(tts), tts);
      assert.ok(tts.indexOf('Hook line.') < tts.indexOf('Subscribe.'));

      // Shorts/local voice never runs faster than TTS_MAX_SPEED (default 1.05).
      process.env.LOCAL_TTS_SPEED = '1.4';
      delete process.env.TTS_MAX_SPEED;
      assert.strictEqual(new AIVideoGenerator({}).buildLocalTtsPayload('hi', 'me.wav').speed, 1.05);

      // 2) Outro/subscribe animations are blocked from stock picks.
      assert.ok(isBlockedStockItem({ label: 'subscribe button thanks for watching' }));
      assert.ok(!isBlockedStockItem({ label: 'spiral galaxy stars' }));

      // 3) Visual beats: 3-7 s shots covering the narration, with stat callouts.
      const narration = 'A light-year is about 9.46 trillion km. Light from the Sun takes 8 minutes to reach Earth. '
        + 'Voyager 1 travels at 17 km/s. Even so it would take tens of thousands of years to reach the nearest star. '
        + 'Proxima Centauri sits 4.24 light-years away. Engineers dream of light sails pushed by lasers. '
        + 'Those sails would weigh only a few grams. Dust grains would hit them like bullets.';
      const beats = buildVisualBeats(narration, { totalSeconds: 60, context: 'interstellar travel' });
      const total = beats.reduce((sum, beat) => sum + beat.seconds, 0);
      assert.ok(Math.abs(total - 60) < 0.05, `beats sum ${total}`);
      assert.ok(beats.length >= 8 && beats.every(beat => beat.seconds >= 2 && beat.seconds <= 7.6), JSON.stringify(beats.map(b => b.seconds)));
      assert.ok(beats.every(beat => beat.query));
      assert.ok(/17 km\/s/.test(extractCallout('Voyager 1 travels at 17 km/s today') || ''));

      // Unique assets per beat (no reuse), blocked items skipped.
      const jpeg = Buffer.alloc(2048, 1);
      const hits = [99, 1, 2, 3, 4, 5].map(id => ({
        id, tags: id === 99 ? 'subscribe, button' : 'space, stars', pageURL: `https://pixabay.com/photos/space-${id}/`, largeImageURL: `https://cdn.example/${id}.jpg`, user: 'u'
      }));
      const fakeFetch = async (url) => {
        if (url.startsWith('https://pixabay.com/api/videos')) return { ok: true, json: async () => ({ hits: [] }) };
        if (url.startsWith('https://pixabay.com/api/')) return { ok: true, json: async () => ({ hits }) };
        return { ok: true, arrayBuffer: async () => jpeg };
      };
      const stock = new StockBRollService({}, { pexelsApiKey: null, pixabayApiKey: 'k', nasaImages: false, cacheDir: dir, fetchImpl: fakeFetch, logger: this.logger });
      const picks = await stock.fetchUniqueForBeats(beats.slice(0, 5).map((beat, index) => ({ ...beat, index })), { clipRatio: 0 });
      const ids = picks.map(pick => pick.asset.externalId);
      assert.strictEqual(picks.length, 5);
      assert.strictEqual(new Set(ids).size, ids.length, `asset reused: ${ids}`);
      assert.ok(!ids.includes('99'), 'subscribe animation was picked');

      // 4) Repetition check + deep research.
      const robotic = analyzeRepetition('NASA delays Artemis launch. NASA delays Artemis launch to 2026, officials say. NASA delays Artemis launch again.', 'NASA delays Artemis launch');
      assert.ok(robotic.repetitive && robotic.titleMentions === 3);
      assert.ok(!analyzeRepetition('The rocket is tall. Engineers found a leak in a valve. Weather also matters for timing.', 'NASA delays Artemis launch').repetitive);
      assert.strictEqual(researchQuery('What If You Rode a Near-Light-Speed Train to the Stars?'), 'Rode a Near-Light-Speed Train to the Stars');
      const ddg = parseDuckDuckGoHtml('<a class="result__a" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fwww.nasa.gov%2Fartemis%2F&amp;rut=x">Artemis <b>II</b></a><a class="result__a" href="https://www.youtube.com/watch?v=1">vid</a>');
      assert.deepStrictEqual(ddg.map(item => item.url), ['https://www.nasa.gov/artemis/']);
      const researchFetch = async (url) => {
        if (url.includes('list=search')) return { ok: true, json: async () => ({ query: { search: [{ title: 'Artemis II' }] } }) };
        if (url.includes('/page/summary/')) return { ok: true, json: async () => ({ type: 'standard', title: 'Artemis II', extract: 'Artemis II is a crewed lunar flyby.', content_urls: { desktop: { page: 'https://en.wikipedia.org/wiki/Artemis_II' } } }) };
        if (url.startsWith('https://html.duckduckgo.com/')) return { ok: true, text: async () => '<a class="result__a" href="https://example.com/a">Other</a><a class="result__a" href="https://www.nasa.gov/artemis/">NASA</a>' };
        return { ok: false, status: 404 };
      };
      const related = await discoverRelatedSources('NASA delays Artemis II', { fetchImpl: researchFetch, limit: 3, knownUrls: ['https://example.com/a'] });
      assert.deepStrictEqual(related.map(item => item.url), ['https://en.wikipedia.org/wiki/Artemis_II', 'https://www.nasa.gov/artemis/']);
      assert.ok(related[0].excerpt.includes('lunar flyby'));
      process.env.DEEP_RESEARCH = 'false';
      assert.deepStrictEqual(await discoverRelatedSources('x', { fetchImpl: researchFetch }), []);
      delete process.env.DEEP_RESEARCH;

      // Script writer: repetitive draft triggers one rewrite; AI intro/conclusion are used.
      const writer = new ScriptWriterAgent({ saveScript: async () => {} }, {});
      const repetitive = { title: 'NASA delays Artemis launch', hook: 'NASA delays Artemis launch.', introduction: 'NASA delays Artemis launch.', sections: [{ title: 'A', content: ['NASA delays Artemis launch again.'] }] };
      const fresh = { title: 'Why Artemis II waited', hook: 'A valve stopped a moon mission.', introduction: 'Engineers found a hydrogen leak.', sections: [{ title: 'Leak', content: ['Cold hydrogen shrinks seals.'] }], conclusion: { recap: ['Safety beat schedule.'], finalThought: 'Would you fly?' } };
      let rewrites = 0;
      writer.aiTextService = { generateText: async () => { rewrites += 1; return JSON.stringify(fresh); } };
      assert.strictEqual((await writer.fixRepetitiveScript(repetitive, 'prompt')).title, fresh.title);
      assert.strictEqual(rewrites, 1);
      assert.strictEqual(writer.normalizeAIIntroduction(fresh.introduction).topicIntro, 'Engineers found a hydrogen leak.');
      assert.deepStrictEqual(writer.normalizeAIConclusion(fresh.conclusion).recap, ['Safety beat schedule.']);

      // 5) Shorts captions: aligned to measured speech and always inside the frame.
      const speech = speechIntervalsFromSilence('[silencedetect] silence_start: 4.0\n[silencedetect] silence_end: 6.0 | silence_duration: 2.0', 10);
      assert.deepStrictEqual(speech, [{ start: 0, end: 4 }, { start: 6, end: 10 }]);
      const aligned = alignTextToSpeech(['one two three four', 'five six seven eight'], speech, 10);
      assert.ok(aligned.some(scene => scene.scriptText === '' && scene.duration >= 1.9), 'pause not kept silent');
      const alignedTotal = aligned.reduce((sum, scene) => sum + scene.duration, 0);
      assert.ok(Math.abs(alignedTotal - 10) < 0.05, `aligned ${alignedTotal}`);
      const layout = layoutVerticalCaptions([
        { scriptText: 'Supercalifragilistic interstellar propulsion systems accelerate spacecraft toward Proxima Centauri b.', duration: 6 },
        { scriptText: 'Dust grains become bullets at relativistic velocities.', duration: 4 }
      ], 10, { width: 1080, height: 1920 });
      assert.ok(layout.captions.length > 1);
      for (const caption of layout.captions) {
        assert.ok(caption.lines.length <= 2, `too many lines: ${caption.lines}`);
        for (const line of caption.lines) {
          const width = require('./utils/kinetic-captions-service').estimateTextWidth(line, caption.fontSize) * layout.popScale;
          assert.ok(width <= layout.usableWidth + 1, `"${line}" ${width}px overflows ${layout.usableWidth}px`);
        }
      }
      assert.ok(layout.marginV >= 1920 * 0.2, 'captions sit in the YouTube UI zone');
    } finally {
      process.env = savedEnv;
      await fs.rm(dir, { recursive: true, force: true }).catch(() => {});
    }
  }

  async testFreeStockVideoPipeline() {
    const assert = require('assert');
    const fs = require('fs').promises;
    const os = require('os');
    const sharp = require('sharp');
    const { AIVideoGenerator, isNoQuotaError, geminiImageQuota, wrapWords } = require('./utils/ai-video-generator');
    const { StockBRollService, buildSearchQueries } = require('./utils/stock-broll-service');
    const { checkFFmpeg, getMediaDuration } = require('./utils/ffmpeg');
    const savedEnv = { ...process.env };
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'yaa-free-'));

    try {
      // Stock queries for a space "What If" must stay in space, not on Earth trains.
      const { queries, niche } = buildSearchQueries('What If You Rode a Near-Light-Speed Train to the Stars?', {});
      assert.strictEqual(niche, 'space');
      assert.ok(/space|galaxy|star|cosmos|nebula/i.test(queries[0]), `first query not space-biased: ${queries[0]}`);
      assert.ok(!/\byou\b|\brode\b/i.test(queries.join(' ')), 'filler words leaked into stock queries');

      // Keyless NASA search maps results and falls back across asset sizes.
      const pngBuffer = await sharp({ create: { width: 64, height: 48, channels: 3, background: '#123' } }).jpeg().toBuffer();
      const padded = Buffer.concat([pngBuffer, Buffer.alloc(1024)]);
      const requested = [];
      const fakeFetch = async (url) => {
        requested.push(url);
        if (url.startsWith('https://images-api.nasa.gov/search')) {
          return { ok: true, json: async () => ({ collection: { items: [{
            data: [{ nasa_id: 'PIA22835', title: 'Galaxy', center: 'JPL' }],
            links: [{ href: 'https://images-assets.nasa.gov/image/PIA22835/PIA22835~small.jpg' }]
          }] } }) };
        }
        if (/~large\.jpg$|~medium\.jpg$/.test(url)) return { ok: false, status: 403 };
        return { ok: true, arrayBuffer: async () => padded };
      };
      const stock = new StockBRollService({}, { pexelsApiKey: null, pixabayApiKey: null, nasaImages: 'auto', cacheDir: dir, fetchImpl: fakeFetch, logger: this.logger });
      assert.strictEqual(stock.isAvailable(), false);
      assert.strictEqual(stock.isAvailableFor({ mediaType: 'photo', text: 'black hole near a star' }), true);
      assert.strictEqual(stock.isAvailableFor({ mediaType: 'video', text: 'black hole near a star' }), false);
      const photos = await stock.fetchForScenes(['a black hole swallowing a star'], { mediaType: 'photo', maxClips: 1 });
      assert.strictEqual(photos.length, 1);
      assert.strictEqual(photos[0].provider, 'nasa');
      assert.ok(photos[0].downloadUrl.endsWith('~orig.jpg'), 'did not fall back past missing ~large/~medium sizes');
      assert.ok(photos[0].provenanceSource.url.includes('images.nasa.gov/details/PIA22835'));

      // Free-tier Gemini image quota errors disable Gemini images for the session.
      assert.ok(isNoQuotaError(new Error('429 RESOURCE_EXHAUSTED ... limit: 0, model: gemini-3.1-flash-image')));
      assert.ok(!isNoQuotaError(new Error('429 Too Many Requests, retry in 20s')));
      geminiImageQuota.exhaustedReason = null;
      const generator = new AIVideoGenerator({});
      generator.gemini = {};
      generator.openai = null;
      generator.generateGeminiImage = async () => { throw new Error('429 RESOURCE_EXHAUSTED: Quota exceeded, limit: 0'); };
      await assert.rejects(() => generator.generateImage('x', path.join(dir, 'a.png')));
      assert.ok(geminiImageQuota.exhaustedReason, 'no-quota error was not cached');
      assert.strictEqual(generator.hasImageProvider(), false);
      geminiImageQuota.exhaustedReason = null;

      // Thumbnail: AI unavailable -> stock photo + title text at 1280x720, never a placeholder.
      process.env.VISUAL_SOURCE = 'stock';
      const bg = path.join(dir, 'bg.jpg');
      await sharp({ create: { width: 720, height: 1280, channels: 3, background: '#224' } }).jpeg().toFile(bg);
      const thumb = await generator.generateThumbnail({ title: 'What If the Sun Vanished for 8 Minutes?' }, 'ethereal', { backgroundImage: bg });
      assert.ok(!thumb.simulated, 'stock thumbnail fell back to a placeholder');
      const meta = await sharp(thumb.path).metadata();
      assert.deepStrictEqual([meta.width, meta.height], [1280, 720]);
      await fs.unlink(thumb.path).catch(() => {});
      assert.ok(wrapWords('one two three four five six seven', 9, 2).pop().endsWith('…'));

      // Timeline: stills fill the narration in short segments interleaved with clips.
      const plan = generator.planTimeline([{ path: 'a.mp4', duration: 10 }, { path: 'b.mp4', duration: 10 }], ['1.jpg', '2.jpg'], 60);
      const planned = plan.reduce((sum, item) => sum + item.duration, 0);
      assert.ok(Math.abs(planned - 60) < 0.01, `timeline ${planned}s != 60s`);
      assert.ok(plan.filter(item => item.type === 'image').every(item => item.duration <= 8.01));
      assert.strictEqual(plan[0].type, 'video');
      assert.strictEqual(plan[1].type, 'image');

      if (!(await checkFFmpeg())) {
        this.logger.warn('FFmpeg unavailable — skipping mixed-SAR and FFmpeg slideshow renders');
        return;
      }

      // Mixed sizes/SARs (incl. a vertical still) must concat cleanly.
      const wide = path.join(dir, 'wide.png');
      const tall = path.join(dir, 'tall.png');
      await sharp({ create: { width: 2560, height: 1440, channels: 3, background: '#335' } }).png().toFile(wide);
      await sharp({ create: { width: 720, height: 1280, channels: 3, background: '#533' } }).png().toFile(tall);
      const timelinePath = path.join(dir, 'timeline.mp4');
      await generator.renderMediaTimeline([
        { type: 'image', path: wide, duration: 1 },
        { type: 'image', path: tall, duration: 1, variant: 1 }
      ], timelinePath, { motionEffect: 'kenburns' });
      const timelineDuration = await getMediaDuration(timelinePath);
      assert.ok(timelineDuration > 1.7 && timelineDuration < 2.3, `mixed timeline is ${timelineDuration}s`);

      // Slideshow without Playwright produces a real MP4 with narration.
      const audio = path.join(dir, 'narration.m4a');
      const { runFFmpeg } = require('./utils/ffmpeg');
      await runFFmpeg(['-y', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=4', '-c:a', 'aac', audio]);
      process.env.IMAGE_SEGMENT_SECONDS = '4';
      const slideshow = path.join(dir, 'slideshow.mp4');
      const out = await generator.generateSlideshowVideo({
        title: 'What If the Moon Disappeared?',
        mainContent: { sections: [{ title: 'Tides', content: ['Tides would shrink. A lot.'] }] }
      }, [wide], audio, slideshow, { slideshowRenderer: 'ffmpeg', motionEffect: 'static' });
      assert.strictEqual(out, slideshow);
      const slideshowDuration = await getMediaDuration(slideshow);
      assert.ok(slideshowDuration > 3, `FFmpeg slideshow is only ${slideshowDuration}s`);
    } finally {
      for (const key of Object.keys(process.env)) if (!(key in savedEnv)) delete process.env[key];
      Object.assign(process.env, savedEnv);
      geminiImageQuota.exhaustedReason = null;
      await fs.rm(dir, { recursive: true, force: true }).catch(() => {});
    }
  }

  async testLocalStackProviders() {
    const { AITextService, PROVIDERS } = require('./utils/ai-text-service');
    const { AIVideoGenerator } = require('./utils/ai-video-generator');

    if (!PROVIDERS.ollama?.local || !PROVIDERS.local_llm?.local) {
      throw new Error('Ollama and local_llm providers must be registered as local');
    }

    const ollamaService = new AITextService({
      aiProvider: { provider: 'ollama', model: 'llama3.3', baseURL: 'http://127.0.0.1:11434/v1' }
    });
    if (!ollamaService.client || ollamaService.model !== 'llama3.3' || !ollamaService.providerName.includes('Ollama')) {
      throw new Error('Ollama failed to initialize without an API key');
    }

    const cm = new CredentialManager();
    cm.credentials = { aiProvider: { provider: 'ollama', model: 'llama3.3' } };
    if (!cm.hasAITextProvider() || !cm.hasLocalGenerationReady()) {
      throw new Error('CredentialManager must recognize local Ollama provider for local generation');
    }

    const generator = new AIVideoGenerator({ localTts: { baseURL: 'http://127.0.0.1:8880/v1', voice: 'af_heart', model: 'kokoro' } });
    if (generator.localTtsUrl !== 'http://127.0.0.1:8880/v1' || generator.localTtsModel !== 'kokoro') {
      throw new Error('AIVideoGenerator did not capture local Kokoro TTS configuration');
    }
  }

  async testNewsAndFreeTierStack() {
    const assert = require('assert');
    const { NewsFeedService, parseFeed } = require('./utils/news-feed-service');
    const { OpportunityRadarService } = require('./utils/opportunity-radar-service');
    const { AITextService, isRateLimitError, rateLimitDelayMs } = require('./utils/ai-text-service');
    const { AIVideoGenerator } = require('./utils/ai-video-generator');

    const now = Date.parse('2026-12-01T12:00:00Z');
    const hoursAgo = hours => new Date(now - hours * 3600000).toUTCString();
    const rss = `<?xml version="1.0"?><rss><channel><title>Tech Daily</title>
      <item><title><![CDATA[OpenWidget releases Gemma &amp; Qwen benchmark]]></title><link>https://techdaily.example/benchmark</link><description>&lt;p&gt;Results&lt;/p&gt;</description><pubDate>${hoursAgo(2)}</pubDate></item>
      <item><title>Old story about telescopes</title><link>https://techdaily.example/old</link><pubDate>${hoursAgo(24 * 30)}</pubDate></item>
      <item><title>Internal link</title><link>http://127.0.0.1/admin</link><pubDate>${hoursAgo(1)}</pubDate></item>
      <item><title>Quantum battery breakthrough announced</title><link>https://techdaily.example/quantum</link><pubDate>${hoursAgo(5)}</pubDate></item>
    </channel></rss>`;
    const atom = `<feed xmlns="http://www.w3.org/2005/Atom"><title>Lab Blog</title>
      <entry><title>OpenWidget Gemma Qwen benchmark releases</title><link rel="alternate" href="https://lab.example/post"/><updated>${new Date(now - 3600000).toISOString()}</updated><summary>Same story</summary></entry>
    </feed>`;

    const parsedAtom = parseFeed(atom, 'https://lab.example/feed');
    assert.strictEqual(parsedAtom.publisher, 'Lab Blog');
    assert.strictEqual(parsedAtom.items[0].url, 'https://lab.example/post');
    const parsedRss = parseFeed(rss, 'https://techdaily.example/rss');
    assert.strictEqual(parsedRss.items[0].title, 'OpenWidget releases Gemma & Qwen benchmark');
    assert.strictEqual(parsedRss.items[0].summary, 'Results');

    const pages = { 'https://techdaily.example/rss': rss, 'https://lab.example/feed': atom };
    const fetched = [];
    const news = new NewsFeedService({
      feeds: ['https://techdaily.example/rss', 'https://lab.example/feed', 'http://10.0.0.5/feed'],
      enabled: true,
      now: () => now,
      fetchImpl: async url => {
        fetched.push(url);
        return { ok: true, status: 200, url, text: async () => pages[url] };
      }
    });
    const result = await news.getCandidates({ recentTopics: ['Quantum battery breakthrough explained'] });
    assert(!fetched.some(url => url.includes('10.0.0.5')), 'private feed URL must not be fetched');
    assert.strictEqual(result.errors.length, 1, 'private feed should be reported as an error');
    assert.strictEqual(result.skippedAsCovered, 1, 'story already covered must be skipped');
    assert.strictEqual(result.candidates.length, 1, `expected only the fresh clustered story, got ${result.candidates.map(c => c.title).join(' | ')}`);
    const [lead] = result.candidates;
    assert.strictEqual(lead.coverageCount, 2, 'two publishers covered the benchmark story');
    assert.strictEqual(lead.sources.length, 2);
    assert(lead.score > lead.freshness && lead.freshness > 90, 'fresh, widely covered story should score high');
    assert(!result.candidates.some(c => c.url.includes('127.0.0.1')), 'private item URL must be dropped');

    const cachedFetches = fetched.length;
    const cached = await news.getCandidates();
    assert(cached.cached && fetched.length === cachedFetches, 'second call should use the cache');
    const disabled = await new NewsFeedService({ enabled: false }).getCandidates();
    assert.strictEqual(disabled.enabled, false);

    const radar = new OpportunityRadarService(null, null, { newsFeeds: { enabled: true, getCandidates: async () => result } });
    const scan = await radar.scanNews({ recentTopics: [] });
    assert.strictEqual(scan.opportunities.length, 1);
    const opportunity = scan.opportunities[0];
    assert.strictEqual(opportunity.sourceType, 'news');
    assert.strictEqual(opportunity.sourceUrl, 'https://lab.example/post');
    assert(opportunity.provenance.every(item => item.sourceType === 'article' && /^https:/.test(item.url)));
    const radarDisabled = new OpportunityRadarService(null, null, { newsFeeds: { enabled: false } });
    assert((await radarDisabled.scanNews()).skippedReason.includes('disabled'));

    // 429 handling: retried with the server's delay; daily quota fails fast.
    assert(isRateLimitError({ status: 429 }) && isRateLimitError(new Error('RESOURCE_EXHAUSTED')));
    assert(!isRateLimitError(new Error('insufficient_quota: check billing')));
    assert.strictEqual(rateLimitDelayMs(new Error('{"retryDelay":"17s"}')), 17000);
    const service = new AITextService({});
    const waits = [];
    service.sleep = async ms => { waits.push(ms); };
    let calls = 0;
    const value = await service._withRateLimitRetry(async () => {
      calls++;
      if (calls < 3) throw Object.assign(new Error('Too Many Requests, retry in 2s'), { status: 429 });
      return 'ok';
    });
    assert.strictEqual(value, 'ok');
    assert.deepStrictEqual(waits, [2000, 2000]);
    calls = 0;
    await assert.rejects(service._withRateLimitRetry(async () => {
      calls++;
      throw Object.assign(new Error('Quota exceeded: GenerateRequestsPerDayPerProjectPerModel-FreeTier'), { status: 429 });
    }));
    assert.strictEqual(calls, 1, 'daily quota errors must not be retried');

    // 503 "high demand" / network errors: retried with backoff, then a fallback model, with a timeout.
    const { isTransientError } = require('./utils/ai-text-service');
    assert(isTransientError(Object.assign(new Error('The model is overloaded'), { status: 503 })));
    assert(isTransientError(new Error('This model is currently experiencing high demand. UNAVAILABLE')));
    assert(isTransientError(new TypeError('fetch failed')));
    assert(!isTransientError(Object.assign(new Error('API key not valid'), { status: 400 })));
    waits.length = 0;
    calls = 0;
    assert.strictEqual(await service._withRateLimitRetry(async () => {
      calls++;
      if (calls < 3) throw Object.assign(new Error('UNAVAILABLE: high demand'), { status: 503 });
      return 'recovered';
    }), 'recovered');
    assert.deepStrictEqual(waits, [5000, 10000]);
    const savedTimeout = process.env.AI_REQUEST_TIMEOUT_MS;
    const savedTransient = process.env.AI_TRANSIENT_MAX_RETRIES;
    process.env.AI_REQUEST_TIMEOUT_MS = '50';
    process.env.AI_TRANSIENT_MAX_RETRIES = '0';
    try {
      await assert.rejects(service._withRateLimitRetry(() => new Promise(() => {})), err => err.code === 'AI_REQUEST_TIMEOUT');
      const models = [];
      const flaky = new AITextService({});
      flaky.sleep = async () => {};
      flaky.model = 'gemini-4-hydrogen';
      flaky.gemini = { models: { generateContent: async request => {
        models.push(request.model);
        if (request.model === 'gemini-4-hydrogen') throw Object.assign(new Error('high demand'), { status: 503 });
        return { text: 'from fallback' };
      } } };
      assert.strictEqual(await flaky.generateText('hi'), 'from fallback');
      assert.deepStrictEqual(models, ['gemini-4-hydrogen', 'gemini-3.8-flash']);

      // Every Gemini model exhausted -> local Ollama model picked for a 6 GB GPU.
      const { pickLocalModel } = require('./utils/ai-text-service');
      const gb = 1024 ** 3;
      assert.strictEqual(pickLocalModel([{ name: 'llama3.3:latest', size: 42 * gb }, { name: 'llama3.2:latest', size: 2 * gb }, { name: 'nomic-embed-text:latest', size: 0.3 * gb }]), 'llama3.2:latest');
      assert.strictEqual(pickLocalModel([{ name: 'gemma3:4b', size: 3.3 * gb }, { name: 'qwen3:8b', size: 5.2 * gb }]), 'qwen3:8b');
      assert.strictEqual(pickLocalModel([{ name: 'llama3.3:70b', size: 42 * gb }]), null);
      const exhausted = new AITextService({});
      exhausted.sleep = async () => {};
      exhausted.model = 'gemini-4-hydrogen';
      exhausted.providerName = 'Google Gemini';
      const tried = [];
      exhausted.gemini = { models: { generateContent: async request => {
        tried.push(request.model);
        throw Object.assign(new Error('Quota exceeded: GenerateRequestsPerDayPerProjectPerModel-FreeTier'), { status: 429 });
      } } };
      exhausted._resolveLocalFallback = async () => ({ model: 'llama3.2:latest', baseURL: 'http://127.0.0.1:11434/v1' });
      exhausted._localClient = { baseURL: 'http://127.0.0.1:11434/v1', chat: { completions: { create: async request => {
        tried.push(`ollama:${request.model}`);
        return { choices: [{ message: { content: '<think>plan</think>Local script' } }] };
      } } } };
      assert.strictEqual(await exhausted.generateText('hi'), 'Local script');
      assert.deepStrictEqual(tried, ['gemini-4-hydrogen', 'gemini-3.8-flash', 'gemini-3.5-flash-lite', 'ollama:llama3.2:latest']);
    } finally {
      if (savedTimeout === undefined) delete process.env.AI_REQUEST_TIMEOUT_MS; else process.env.AI_REQUEST_TIMEOUT_MS = savedTimeout;
      if (savedTransient === undefined) delete process.env.AI_TRANSIENT_MAX_RETRIES; else process.env.AI_TRANSIENT_MAX_RETRIES = savedTransient;
    }

    // Grounding: tools are added when enabled and dropped when the key cannot use them.
    const previousGrounding = process.env.GEMINI_SEARCH_GROUNDING;
    process.env.GEMINI_SEARCH_GROUNDING = 'true';
    try {
      const requests = [];
      const gemini = new AITextService({});
      gemini.model = 'gemini-4-hydrogen';
      gemini.gemini = {
        models: {
          generateContent: async request => {
            requests.push(request);
            if (request.config.tools) {
              return {
                text: 'grounded',
                candidates: [{ groundingMetadata: { groundingChunks: [{ web: { uri: 'https://news.example/a', title: 'A' } }] } }]
              };
            }
            return { text: 'plain' };
          }
        }
      };
      assert.strictEqual(await gemini.generateText('hi', { grounding: true }), 'grounded');
      assert.deepStrictEqual(gemini.lastGrounding.sources, [{ url: 'https://news.example/a', title: 'A' }]);
      assert.strictEqual(await gemini.generateText('hi'), 'plain');
      assert.strictEqual(gemini.lastGrounding, null);

      requests.length = 0;
      gemini.gemini.models.generateContent = async request => {
        requests.push(request);
        if (request.config.tools) throw Object.assign(new Error('Search grounding is not supported on the free tier'), { status: 400 });
        return { text: 'fallback' };
      };
      assert.strictEqual(await gemini.generateText('hi', { grounding: true }), 'fallback');
      assert.strictEqual(requests.length, 2);
      assert(!requests[1].config.tools, 'fallback request must not include tools');
    } finally {
      if (previousGrounding === undefined) delete process.env.GEMINI_SEARCH_GROUNDING;
      else process.env.GEMINI_SEARCH_GROUNDING = previousGrounding;
    }

    // Own-voice local TTS: Chatterbox options, chunking, and endpoint shape.
    const envKeys = ['LOCAL_TTS_SEED', 'LOCAL_TTS_SPEED', 'LOCAL_TTS_LANGUAGE'];
    const savedEnv = Object.fromEntries(envKeys.map(key => [key, process.env[key]]));
    try {
      const generator = new AIVideoGenerator({ localTts: { baseURL: 'http://127.0.0.1:8004/v1', voice: 'my_voice.wav', model: 'chatterbox' } });
      assert.deepStrictEqual(generator.localTtsEndpoints(), {
        speech: 'http://127.0.0.1:8004/v1/audio/speech',
        root: 'http://127.0.0.1:8004'
      });
      envKeys.forEach(key => delete process.env[key]);
      assert.deepStrictEqual(Object.keys(generator.buildLocalTtsPayload('hi', 'my_voice.wav')).sort(), ['input', 'model', 'response_format', 'voice']);
      Object.assign(process.env, { LOCAL_TTS_SEED: '42', LOCAL_TTS_SPEED: '0.95', LOCAL_TTS_LANGUAGE: 'en' });
      const payload = generator.buildLocalTtsPayload('hi', 'my_voice.wav');
      assert.strictEqual(payload.seed, 42);
      assert.strictEqual(payload.speed, 0.95);
      assert.strictEqual(payload.language, 'en');

      const script = 'First sentence is here. Second one follows! Is this the third? ' + 'word '.repeat(80).trim() + '.';
      const chunks = generator.splitTextForTTS(script, 60);
      assert(chunks.length > 2 && chunks.every(chunk => chunk.length <= 60), 'chunks must respect the size limit');
      assert.strictEqual(chunks.join(' ').replace(/\s+/g, ' '), script.replace(/\s+/g, ' '), 'chunking must not drop text');
      assert.deepStrictEqual(generator.splitTextForTTS('Short.', 1500), ['Short.']);
    } finally {
      envKeys.forEach(key => {
        if (savedEnv[key] === undefined) delete process.env[key];
        else process.env[key] = savedEnv[key];
      });
    }
  }

  async testSourceIngestAndExportPack() {
    const fs = require('fs').promises;
    const os = require('os');
    const { SourceIngestService, assertSafePublicUrl } = require('./utils/source-ingest-service');
    const { ExportPackService } = require('./utils/export-pack-service');

    let blocked = false;
    try { assertSafePublicUrl('http://127.0.0.1:3456/secret'); } catch (_e) { blocked = true; }
    if (!blocked) throw new Error('SSRF guard failed to block loopback URL');
    blocked = false;
    try { assertSafePublicUrl('http://169.254.169.254/latest/meta-data/'); } catch (_e) { blocked = true; }
    if (!blocked) throw new Error('SSRF guard failed to block link-local metadata IP');

    const ingest = new SourceIngestService({
      fetchImpl: async url => {
        if (url.includes('api.github.com/repos/demo/tool')) {
          return {
            ok: true,
            text: async () => JSON.stringify({
              full_name: 'demo/tool',
              description: 'Fast local video workflow engine',
              language: 'JavaScript',
              stargazers_count: 1500,
              default_branch: 'main',
              topics: ['ai', 'video']
            })
          };
        }
        return {
          ok: true,
          text: async () => '# Demo Tool\n\n- Zero-key Ollama mode\n- Kinetic word-by-word captions\n\nBuild videos locally in 60 seconds without cloud lock-in.'
        };
      }
    });
    const brief = await ingest.ingestUrl('https://github.com/demo/tool');
    if (brief.kind !== 'github_repo' || !brief.provenanceSource?.url.includes('github.com/demo/tool') || brief.keyPoints.length < 3) {
      throw new Error('GitHub repo ingest did not return structured brief and provenance');
    }

    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'yaa-export-'));
    const db = new Database({ dbPath: path.join(dir, 'test.db') });
    await db.initialize();
    try {
      const prodId = 'export_prod_1';
      const prod = {
        id: prodId, status: 'needs_review',
        strategy: { topic: 'Local AI Video Workflows', contentType: 'tutorial' },
        script: {
          title: 'How to Run an AI Video Pipeline 100% Locally',
          hook: { text: 'You can build a full video workflow without paying a single cloud API bill.' },
          mainContent: { sections: [{ title: 'Ollama + Kokoro', content: 'Pair local LLMs with open TTS and Pexels stock B-roll.' }] },
          conclusion: { finalThought: 'Keep your keys and footage on your own machine.' }
        },
        seo: { title: 'How to Run an AI Video Pipeline 100% Locally', description: 'Step-by-step local guide.', tags: ['ollama', 'opensource', 'youtube'] },
        assets: { finalVideo: { path: path.join(dir, 'video.mp4') }, thumbnail: { path: path.join(dir, 'thumb.png') } },
        timeline: {}
      };
      await db.saveProductionData(prod);
      await db.saveProductionSnapshot(prod);

      const service = new ExportPackService(db, { outputRoot: path.join(dir, 'exports') });
      const pack = await service.buildExportPack(prodId);
      if (!pack.platforms.tiktok.caption || !pack.platforms.instagramReels.caption || !pack.platforms.linkedin.post) {
        throw new Error('Export pack missing platform copy');
      }
      if (!pack.platforms.xThread.posts.length || pack.platforms.xThread.posts.some(p => p.length > 280)) {
        throw new Error('Export pack X thread exceeded 280-character limit');
      }
      const stat = await fs.stat(pack.markdownPath);
      if (!stat.isFile() || stat.size < 100) throw new Error('Export pack Markdown file was not written');
    } finally {
      await db.close();
      await fs.rm(dir, { recursive: true, force: true });
    }
  }

  async testMCPServer() {
    const fs = require('fs').promises;
    const os = require('os');
    const { YouTubeAutomationMCPServer } = require('./mcp/server');

    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'yaa-mcp-'));
    const db = new Database({ dbPath: path.join(dir, 'mcp.db') });
    await db.initialize();
    try {
      const server = new YouTubeAutomationMCPServer({ db });
      const initRes = await server.handleMessage({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} });
      if (!initRes?.result?.serverInfo?.name) throw new Error('MCP initialize failed');

      const toolsRes = await server.handleMessage({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} });
      const toolNames = toolsRes.result.tools.map(t => t.name);
      for (const required of ['get_pipeline_status', 'list_channel_recipes', 'ingest_source_url', 'build_export_pack', 'get_run_receipt', 'list_opportunities']) {
        if (!toolNames.includes(required)) throw new Error(`MCP server missing tool: ${required}`);
      }

      const recipeRes = await server.handleMessage({
        jsonrpc: '2.0', id: 3, method: 'tools/call',
        params: { name: 'list_channel_recipes', arguments: {} }
      });
      const parsed = JSON.parse(recipeRes.result.content[0].text);
      if (!Array.isArray(parsed.recipes) || parsed.recipes.length < 5) {
        throw new Error('MCP list_channel_recipes returned invalid payload');
      }

      const resList = await server.handleMessage({ jsonrpc: '2.0', id: 4, method: 'resources/list', params: {} });
      if (!resList.result.resources.some(r => r.uri === 'yaa://recipes')) {
        throw new Error('MCP resources/list missing yaa://recipes');
      }

      // Verify backwards-compatible shim exists
      const shim = require('./agents/content-strategy-agent-mcp');
      if (typeof shim.startMCPServer !== 'function') throw new Error('Legacy MCP shim missing startMCPServer');
    } finally {
      await db.close();
      await fs.rm(dir, { recursive: true, force: true });
    }
  }

  async testOpportunityRadar() {
    const fs = require('fs').promises;
    const os = require('os');
    const { OpportunityRadarService } = require('./utils/opportunity-radar-service');

    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'yaa-radar-'));
    const db = new Database({ dbPath: path.join(dir, 'radar.db') });
    await db.initialize();
    try {
      await db.saveChannelStrategy({
        objective: 'Build an engineering history channel',
        audience: 'Engineering enthusiasts',
        contentPillars: ['Forgotten engineering projects', 'Bridges and aviation'],
        status: 'active'
      });

      const fakeYouTube = {
        search: {
          list: async () => ({
            data: {
              items: [
                { id: { videoId: 'v1' } },
                { id: { videoId: 'v2' } },
                { id: { videoId: 'v3' } },
                { id: { videoId: 'v4' } }
              ]
            }
          })
        },
        videos: {
          list: async () => ({
            data: {
              items: [
                { id: 'v1', snippet: { title: 'Normal video 1', channelTitle: 'EngPeer', publishedAt: new Date(Date.now() - 5 * 86400000).toISOString() }, statistics: { viewCount: '20000', likeCount: '800', commentCount: '50' } },
                { id: 'v2', snippet: { title: 'Normal video 2', channelTitle: 'EngPeer', publishedAt: new Date(Date.now() - 8 * 86400000).toISOString() }, statistics: { viewCount: '22000', likeCount: '900', commentCount: '60' } },
                { id: 'v3', snippet: { title: 'Normal video 3', channelTitle: 'EngPeer', publishedAt: new Date(Date.now() - 12 * 86400000).toISOString() }, statistics: { viewCount: '24000', likeCount: '950', commentCount: '70' } },
                { id: 'v4', snippet: { title: 'Forgotten Bridge Engineering Secret', channelTitle: 'EngPeer', publishedAt: new Date(Date.now() - 4 * 86400000).toISOString() }, statistics: { viewCount: '165000', likeCount: '9100', commentCount: '600' } }
              ]
            }
          })
        }
      };

      const radar = new OpportunityRadarService(db, null, { youtubeClient: fakeYouTube });
      const scan = await radar.scan({ force: true, competitorChannelIds: ['UC_PEER_1'] });
      if (scan.opportunities.length !== 1) throw new Error(`Expected 1 outlier opportunity, got ${scan.opportunities.length}`);
      const opp = scan.opportunities[0];
      if (!opp.outlierMultiplier || opp.outlierMultiplier < 6) {
        throw new Error(`Expected >= 6x outlier multiplier, got ${opp.outlierMultiplier}`);
      }
      if (!opp.missingSignals.includes('competition_density')) {
        throw new Error('Missing competition signal must be explicitly reported, never invented');
      }

      // Must fail without explicit confirmation
      let rejected = false;
      try { await radar.approveOpportunity(opp.id, {}); } catch (_e) { rejected = true; }
      if (!rejected) throw new Error('Opportunity approval must require confirmed: true');

      const approved = await radar.approveOpportunity(opp.id, { confirmed: true });
      if (approved.status !== 'approved' || !approved.promotedIdeaId) {
        throw new Error('Approved opportunity did not promote to editorial backlog');
      }
      const forPlanning = await radar.getApprovedOpportunitiesForPlanning();
      if (forPlanning.length !== 1 || forPlanning[0].id !== opp.id) {
        throw new Error('Approved opportunity not surfaced for Autonomous Operator planning');
      }
    } finally {
      await db.close();
      await fs.rm(dir, { recursive: true, force: true });
    }
  }

  async testLocalizationDubbingStudio() {
    const fs = require('fs').promises;
    const os = require('os');
    const { LocalizationDubbingService } = require('./utils/localization-dubbing-service');
    const { checkFFmpeg, runFFmpeg } = require('./utils/ffmpeg');

    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'yaa-loc-'));
    const db = new Database({ dbPath: path.join(dir, 'loc.db') });
    await db.initialize();
    try {
      const sourceVideo = path.join(dir, 'source.mp4');
      const hasFFmpeg = await checkFFmpeg();
      if (hasFFmpeg) {
        await runFFmpeg([
          '-y', '-f', 'lavfi', '-i', 'color=c=#1e293b:s=320x180:r=24:d=2',
          '-f', 'lavfi', '-i', 'sine=frequency=440:duration=2',
          '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', sourceVideo
        ]);
      }

      const prodId = 'loc_prod_1';
      const prod = {
        id: prodId, status: 'published',
        strategy: { topic: 'Concorde Engineering', contentType: 'story' },
        script: { title: 'Why Concorde Ended', fullScript: 'Only twenty Concordes were built.' },
        seo: { title: 'Why Concorde Ended', description: 'Archival engineering breakdown.', tags: ['concorde', 'aviation'] },
        assets: { finalVideo: { path: hasFFmpeg ? sourceVideo : null, simulated: false, duration: 4 } },
        timeline: {}
      };
      await db.saveProductionData(prod);
      await db.saveProductionSnapshot(prod);
      await db.replaceProductionScenes(prodId, [{
        id: 'sc1', position: 0, label: 'Hook', duration: 4,
        scriptText: 'Only twenty Concordes were built.', prompt: 'Concorde runway',
        narrationStatus: 'current', status: 'ready'
      }]);
      const sched = await db.saveScheduleEntry({
        productionId: prodId, title: prod.seo.title,
        publishTime: new Date().toISOString(), status: 'scheduled',
        priority: 50, metadata: {}
      });
      await db.updateScheduleEntry({
        ...sched,
        status: 'published',
        youtubeId: 'YT_LOC_123',
        youtubeUrl: 'https://youtu.be/YT_LOC_123',
        publishedAt: new Date().toISOString()
      });

      const mockAI = {
        client: true, providerName: 'MockAI', model: 'mock-translator',
        generateText: async () => JSON.stringify({
          translatedTitle: 'Por qué terminó el Concorde',
          translatedDescription: 'Análisis histórico de ingeniería.',
          translatedTags: ['concorde', 'aviacion'],
          scenes: [{ sceneId: 'sc1', translatedText: 'Solo se construyeron veinte Concordes.' }]
        })
      };
      const mockVideoGen = {
        lastNarrationResult: null,
        generateTTSAudio: async (_text, outPath) => {
          if (hasFFmpeg) {
            await runFFmpeg(['-y', '-f', 'lavfi', '-i', 'sine=frequency=330:duration=2', '-c:a', 'libmp3lame', outPath]);
          } else {
            await fs.writeFile(outPath, Buffer.alloc(1024, 2));
          }
          mockVideoGen.lastNarrationResult = { status: 'ready', path: outPath, provider: 'local_tts', model: 'kokoro', simulated: false };
          return outPath;
        },
        isUsableAudioFile: async () => true
      };
      let updatedLocalizations = null;
      let uploadedCaptionLang = null;
      const mockYouTube = {
        videos: {
          list: async () => ({ data: { items: [{ id: 'YT_LOC_123', localizations: {} }] } }),
          update: async ({ requestBody }) => { updatedLocalizations = requestBody.localizations; return { data: {} }; }
        },
        captions: {
          insert: async ({ requestBody }) => { uploadedCaptionLang = requestBody.snippet.language; return { data: { id: 'cap_es_1' } }; }
        }
      };

      const service = new LocalizationDubbingService(db, mockAI, mockVideoGen, null, {
        dataRoot: path.join(dir, 'localizations'),
        youtubeClient: mockYouTube
      });
      const loc = await service.createLocalization(prodId, { languageCode: 'es', generateDub: true });
      if (loc.languageCode !== 'es' || !loc.captionsSrtPath || !loc.dubbedAudioPath) {
        throw new Error('Localization package did not create translated captions and dubbed audio');
      }
      if (hasFFmpeg && !loc.dubbedVideoPath) {
        throw new Error('Localization package did not mux standalone dubbed MP4');
      }
      if (!loc.handoffNotes?.includes('studio.youtube.com')) {
        throw new Error('Missing YouTube Studio multi-audio handoff checklist');
      }

      // Cannot publish before separate human approval
      let blocked = false;
      try { await service.publishLocalization(loc.id, { confirmed: true }); } catch (_e) { blocked = true; }
      if (!blocked) throw new Error('Unapproved localization must not publish');

      const approved = await service.approveLocalization(loc.id, { confirmed: true });
      if (approved.status !== 'approved') throw new Error('Localization approval failed');

      const published = await service.publishLocalization(loc.id, { confirmed: true });
      if (published.status !== 'published' || !updatedLocalizations?.es || uploadedCaptionLang !== 'es') {
        throw new Error('Localized metadata and caption publishing failed');
      }
    } finally {
      await db.close();
      await fs.rm(dir, { recursive: true, force: true });
    }
  }

  async testFeedSimulatorReceiptsAndDemo() {
    const { YouTubeAutomationAgent } = require('./index');
    const { parseArgs } = require('./bin/cli');

    const parsedCli = parseArgs(['create', 'Why Concorde failed', '--short', '--recipe', 'faceless-history']);
    if (parsedCli.command !== 'create' || !parsedCli.flags.short || parsedCli.flags.recipe !== 'faceless-history') {
      throw new Error('CLI argument parser failed');
    }

    // Boot full agent in isolated interactive Demo Mode
    const agent = new YouTubeAutomationAgent({ demoMode: true });
    const ok = await agent.initialize();
    if (!ok || !agent.demoMode || agent.setupRequired) {
      throw new Error('Demo sandbox failed to initialize cleanly');
    }

    try {
      const opps = await agent.radar.listOpportunities();
      if (opps.length < 2) throw new Error('Demo sandbox did not seed outlier opportunities');

      const feed = await agent.feedSimulator.simulateFeed('demo_prod_concorde', { includeLive: false });
      if (feed.competitorSource !== 'layout_preview_only' || feed.competitors.length < 3) {
        throw new Error('Feed simulator fallback layout failed');
      }

      const receipt = await agent.receipts.buildReceipt('demo_prod_concorde');
      if (!receipt.svg.includes('<svg') || !receipt.svg.includes('RUN RECEIPT') || receipt.xPost.length > 280) {
        throw new Error('Run Receipt SVG or X post output is invalid');
      }

      const pack = await agent.exportPack.buildExportPack('demo_prod_concorde', { writeFiles: false });
      if (!pack.platforms.tiktok || !pack.platforms.xThread) {
        throw new Error('Demo export pack failed');
      }

      // Verify HTTP endpoints live on an ephemeral loopback port in Demo Mode
      const server = await new Promise(resolve => {
        const s = agent.app.listen(0, '127.0.0.1', () => resolve(s));
      });
      try {
        const base = `http://127.0.0.1:${server.address().port}`;
        const dashRes = await fetch(`${base}/api/dashboard`).then(r => r.json());
        if (!dashRes.system?.demoMode || !dashRes.recipes?.length || !dashRes.opportunities?.length) {
          throw new Error('Demo /api/dashboard missing demoMode, recipes, or opportunities');
        }
        const svgRes = await fetch(`${base}/api/content/demo_prod_concorde/receipt.svg`);
        const svgBody = await svgRes.text();
        if (svgRes.status !== 200 || !svgBody.includes('<svg')) {
          throw new Error('GET /api/content/:id/receipt.svg failed');
        }
        const feedRes = await fetch(`${base}/api/content/demo_prod_concorde/feed-preview`).then(r => r.json());
        if (!feedRes.success || !feedRes.result?.targetVideo) {
          throw new Error('GET /api/content/:id/feed-preview failed');
        }
        const blockedPublish = await fetch(`${base}/publish/demo_prod_concorde`, { method: 'POST' });
        if (blockedPublish.status !== 403) {
          throw new Error(`Demo mode must block live /publish with 403, got ${blockedPublish.status}`);
        }
      } finally {
        await new Promise(resolve => server.close(resolve));
      }
    } finally {
      await agent.db?.close().catch(() => {});
      if (agent.demoAssetsDir) {
        const fs = require('fs').promises;
        await fs.rm(path.dirname(agent.demoAssetsDir), { recursive: true, force: true }).catch(() => {});
      }
    }
  }
}

// Run tests if called directly
if (require.main === module) {
  const tester = new SystemTest();
  tester.runAllTests()
    .then(success => process.exit(success ? 0 : 1))
    .catch(error => {
      console.error(chalk.red('Test runner failed:'), error);
      process.exit(1);
    });
}

module.exports = { SystemTest };
