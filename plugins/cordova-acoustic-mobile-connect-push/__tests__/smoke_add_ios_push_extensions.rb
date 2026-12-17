#!/usr/bin/env ruby
# frozen_string_literal: true

# Smoke test for add_ios_push_extensions.rb
#
# Creates a minimal in-memory xcodeproj (App target), runs the script against it,
# and asserts that ConnectNSE + ConnectNCE targets are created with the expected
# build phases and embed wiring. Then runs a second time to verify idempotency.
#
# Run: ruby __tests__/smoke_add_ios_push_extensions.rb
# Requires: xcodeproj gem (ships with CocoaPods)

require 'xcodeproj'
require 'tmpdir'
require 'fileutils'

SCRIPT   = File.expand_path('../src/ios/add_ios_push_extensions.rb', __dir__)
BUNDLE_ID = 'co.acoustic.smoke.test'
VARIANT   = 'AcousticConnectDebug'

abort "Script not found: #{SCRIPT}" unless File.exist?(SCRIPT)

def assert(condition, message)
  if condition
    puts "  ✓ #{message}"
  else
    abort "  ✗ FAILED: #{message}"
  end
end

Dir.mktmpdir('acoustic-smoke-') do |tmp|
  # ── Build minimal xcodeproj ─────────────────────────────────────────────────
  proj_path = File.join(tmp, 'App.xcodeproj')
  proj = Xcodeproj::Project.new(proj_path)
  app_target = proj.new_target(:application, 'App', :ios, '15.1')
  app_target.build_configurations.each do |c|
    c.build_settings['PRODUCT_BUNDLE_IDENTIFIER'] = BUNDLE_ID
  end
  proj.save

  # Directories expected by the script (source refs are relative to SRCROOT = tmp)
  {
    'ConnectNSE' => 'NotificationService.swift',
    'ConnectNCE' => 'NotificationViewController.swift',
  }.each do |ext, src|
    dir = File.join(tmp, ext)
    FileUtils.mkdir_p(dir)
    File.write(File.join(dir, src),               "// placeholder\n")
    File.write(File.join(dir, "#{ext}-Info.plist"), "<?xml version=\"1.0\"?><plist version=\"1.0\"><dict/></plist>\n")
    File.write(File.join(dir, "#{ext}.entitlements"), "<?xml version=\"1.0\"?><plist version=\"1.0\"><dict/></plist>\n")
  end

  env = {
    'ACOUSTIC_PROJECT_PATH'  => proj_path,
    'ACOUSTIC_APP_TARGET'    => 'App',
    'ACOUSTIC_APP_BUNDLE_ID' => BUNDLE_ID,
    'ACOUSTIC_SDK_VARIANT'   => VARIANT,
  }

  # ── First run ───────────────────────────────────────────────────────────────
  puts "\nRun 1:"
  ok = system(env, 'ruby', SCRIPT, exception: false)
  assert ok, 'script exits 0'

  proj2 = Xcodeproj::Project.open(proj_path)

  %w[ConnectNSE ConnectNCE].each do |name|
    t = proj2.targets.find { |x| x.name == name }
    assert t, "#{name} target exists"

    has_xcfw = t.build_phases.any? { |p| p.respond_to?(:name) && p.name&.include?('xcframeworks') }
    assert has_xcfw, "#{name} has xcframeworks locking script phase"

    src_idx  = t.build_phases.index(t.source_build_phase)
    xcfw_idx = t.build_phases.index { |p| p.respond_to?(:name) && p.name&.include?('xcframeworks') }
    assert xcfw_idx && src_idx && xcfw_idx < src_idx,
           "#{name} xcframeworks phase is before Compile Sources"

    # The entire point of this script's *-Info.plist naming is that
    # cordova-ios's pbxproj parser requires it — assert the build setting
    # itself, not just that the target exists.
    expected_plist = "#{name}/#{name}-Info.plist"
    bad_setting = t.build_configurations.reject { |c| c.build_settings['INFOPLIST_FILE'] == expected_plist }
    assert bad_setting.empty?, "#{name} INFOPLIST_FILE is '#{expected_plist}' in every configuration"
  end

  app = proj2.targets.find { |t| t.name == 'App' }
  embed = app.copy_files_build_phases.find { |p| p.symbol_dst_subfolder_spec == :plug_ins }
  assert embed, 'App has Embed Foundation Extensions phase'

  embed_names = embed.files.map(&:display_name)
  %w[ConnectNSE ConnectNCE].each do |name|
    assert embed_names.any? { |n| n.include?(name) }, "#{name} is embedded in App"
  end

  deps = app.dependencies.map { |d| d.name }
  %w[ConnectNSE ConnectNCE].each do |name|
    assert deps.include?(name), "#{name} is a dependency of App"
  end

  # Every native source of the plugin must reach the App target, the launch-notification holder and its +load hook
  # included, and none of them may stay in an extension: a file this script does not register is dropped from every target.
  PLUGIN_SOURCES = %w[ConnectPlugin.swift ConnectPushLaunchHolder.swift ConnectPushLaunchHook.m].freeze
  PLUGIN_SOURCES.each do |file|
    in_app = app.source_build_phase.files.count { |bf| bf.file_ref&.path.to_s.end_with?(file) }
    assert in_app == 1, "#{file} is in the Compile Sources of App exactly once"
    %w[ConnectNSE ConnectNCE].each do |name|
      t = proj2.targets.find { |x| x.name == name }
      assert t.source_build_phase.files.none? { |bf| bf.file_ref&.path.to_s.end_with?(file) },
             "#{file} is not in the Compile Sources of #{name}"
    end
  end

  # ── Second run (idempotency) ─────────────────────────────────────────────────
  puts "\nRun 2 (idempotency):"
  ok2 = system(env, 'ruby', SCRIPT, exception: false)
  assert ok2, 'second run exits 0'

  proj3 = Xcodeproj::Project.open(proj_path)
  nse_count = proj3.targets.count { |t| t.name == 'ConnectNSE' }
  nce_count = proj3.targets.count { |t| t.name == 'ConnectNCE' }
  assert nse_count == 1, 'no duplicate ConnectNSE target'
  assert nce_count == 1, 'no duplicate ConnectNCE target'

  app3      = proj3.targets.find { |t| t.name == 'App' }
  embed3    = app3.copy_files_build_phases.find { |p| p.symbol_dst_subfolder_spec == :plug_ins }
  embed3_ct = embed3&.files&.count { |f| %w[ConnectNSE ConnectNCE].any? { |n| f.display_name.include?(n) } }
  assert embed3_ct == 2, 'no duplicate embed entries (exactly 2 extension files)'
  PLUGIN_SOURCES.each do |file|
    in_app3 = app3.source_build_phase.files.count { |bf| bf.file_ref&.path.to_s.end_with?(file) }
    assert in_app3 == 1, "#{file} is still in the Compile Sources of App exactly once after a second run"
  end

  # ── Run 3 (SDK variant switch, e.g. useRelease false -> true) ───────────────
  # Regression coverage for: stale "[CP] Prepare <old variant> xcframeworks"
  # phase left behind after a Debug<->Release pod switch, whose xcfilelist no
  # longer exists post-switch and fails the Xcode build outright.
  new_variant = 'AcousticConnect'
  puts "\nRun 3 (SDK variant switch #{VARIANT} -> #{new_variant}):"
  ok3 = system(env.merge('ACOUSTIC_SDK_VARIANT' => new_variant), 'ruby', SCRIPT, exception: false)
  assert ok3, 'third run (variant switch) exits 0'

  proj4 = Xcodeproj::Project.open(proj_path)
  %w[ConnectNSE ConnectNCE].each do |name|
    t = proj4.targets.find { |x| x.name == name }
    xcfw_phases = t.build_phases.select { |p| p.respond_to?(:name) && p.name&.include?('xcframeworks') }
    assert xcfw_phases.length == 1, "#{name} has exactly one xcframeworks phase after variant switch"
    assert xcfw_phases.first.name.include?(new_variant), "#{name}'s xcframeworks phase reflects the new variant (#{new_variant})"
    assert xcfw_phases.none? { |p| p.name.include?(VARIANT) }, "#{name} has no stale #{VARIANT} xcframeworks phase left behind"
  end

  # ── Run 4 (stale ConnectPlugin.swift reference recovery) ────────────────────
  # Regression coverage for a real bug report: after a plugin rm/add cycle, a
  # stale PBXFileReference/PBXBuildFile for ConnectPlugin.swift at the bare
  # parent path ("App/Plugins/ConnectPlugin.swift", missing the per-plugin-id
  # subdirectory the file actually lives in on disk) survived because the
  # previous matching logic only checked basename suffix, not the full path —
  # Xcode then failed the build with "Build input file cannot be found"
  # since no file exists at that stale path. Reproduced end-to-end against a
  # real generated project and confirmed a real xcodebuild fails/succeeds
  # accordingly; this asserts the pbxproj-level recovery in isolation.
  expected_path = 'App/Plugins/co.acoustic.connect.push/ConnectPlugin.swift'

  puts "\nRun 4 (stale ConnectPlugin.swift reference recovery):"
  proj5 = Xcodeproj::Project.open(proj_path)
  app5  = proj5.targets.find { |t| t.name == 'App' }
  sources5 = app5.source_build_phase

  correct_ct = proj5.files.count { |f| f.full_path.to_s == expected_path }
  assert correct_ct == 1, 'exactly one correct ConnectPlugin.swift reference before corruption'

  # Simulate the bug: remove the correct reference, add a stale bare one.
  sources5.files.select { |bf| bf.file_ref && bf.file_ref.path.to_s.include?('ConnectPlugin') }.each do |bf|
    sources5.remove_build_file(bf)
  end
  proj5.files.select { |f| f.full_path.to_s == expected_path }.each(&:remove_from_project)
  plugins_group = proj5.main_group.find_subpath('App/Plugins', false)
  stale_ref = plugins_group.new_reference('ConnectPlugin.swift')
  sources5.add_file_reference(stale_ref)
  proj5.save

  ok4 = system(env.merge('ACOUSTIC_SDK_VARIANT' => new_variant), 'ruby', SCRIPT, exception: false)
  assert ok4, 'fourth run (stale reference recovery) exits 0'

  proj6 = Xcodeproj::Project.open(proj_path)
  app6  = proj6.targets.find { |t| t.name == 'App' }

  matching_refs = proj6.files.select { |f| f.full_path.to_s.end_with?('ConnectPlugin.swift') }
  assert matching_refs.length == 1, 'exactly one ConnectPlugin.swift reference after recovery (stale one purged)'
  assert matching_refs.first.full_path.to_s == expected_path, 'surviving reference is at the correct, full subdirectoried path'

  compile_sources_refs = app6.source_build_phase.files.select { |bf| bf.file_ref && bf.file_ref.full_path.to_s.end_with?('ConnectPlugin.swift') }
  assert compile_sources_refs.length == 1, 'exactly one ConnectPlugin.swift entry in Compile Sources after recovery'
  assert compile_sources_refs.first.file_ref.full_path.to_s == expected_path, 'Compile Sources entry is at the correct, full subdirectoried path'

  # ── Run 5 (idempotency after recovery) ───────────────────────────────────────
  # Guards against a second regression found while fixing this: creating the
  # ConnectPlugin.swift reference via a group per path segment (rather than
  # under the real physical "Plugins" group with the subdirectory embedded in
  # the file's own relative path) produced a virtual, unpathed intermediate
  # group — full_path silently dropped that segment, so every subsequent run
  # saw a "mismatch" and re-purged/re-created the same reference forever.
  puts "\nRun 5 (idempotency after recovery):"
  ok5 = system(env.merge('ACOUSTIC_SDK_VARIANT' => new_variant), 'ruby', SCRIPT, exception: false)
  assert ok5, 'fifth run exits 0'

  proj7 = Xcodeproj::Project.open(proj_path)
  app7  = proj7.targets.find { |t| t.name == 'App' }
  final_refs = proj7.files.select { |f| f.full_path.to_s.end_with?('ConnectPlugin.swift') }
  assert final_refs.length == 1, 'still exactly one ConnectPlugin.swift reference — no re-purge churn on a stable project'
  final_cs = app7.source_build_phase.files.select { |bf| bf.file_ref && bf.file_ref.full_path.to_s.end_with?('ConnectPlugin.swift') }
  assert final_cs.length == 1, 'still exactly one Compile Sources entry — no re-purge churn on a stable project'

  # ── Run 6 (legacy bare "Info.plist" migration) ───────────────────────────────
  # Simulates a project whose ConnectNSE/ConnectNCE target was created by a
  # pre-fix version of this script: INFOPLIST_FILE pointing at the bare
  # "Info.plist" and a matching stale group reference. The `unless target`
  # creation block never runs again for an existing target, so this has to be
  # healed by the "every run" migration section, not the creation path.
  puts "\nRun 6 (legacy bare Info.plist migration):"
  proj8 = Xcodeproj::Project.open(proj_path)

  %w[ConnectNSE ConnectNCE].each do |name|
    t = proj8.targets.find { |x| x.name == name }
    legacy_path = "#{name}/Info.plist"
    correct_path = "#{name}/#{name}-Info.plist"

    t.build_configurations.each { |c| c.build_settings['INFOPLIST_FILE'] = legacy_path }

    group = proj8.main_group.find_subpath(name, false)
    group.files.select { |f| f.path == correct_path }.each(&:remove_from_project)
    group.new_reference(legacy_path)
  end
  proj8.save

  ok6 = system(env.merge('ACOUSTIC_SDK_VARIANT' => new_variant), 'ruby', SCRIPT, exception: false)
  assert ok6, 'sixth run (legacy migration) exits 0'

  proj9 = Xcodeproj::Project.open(proj_path)
  %w[ConnectNSE ConnectNCE].each do |name|
    t = proj9.targets.find { |x| x.name == name }
    legacy_path = "#{name}/Info.plist"
    correct_path = "#{name}/#{name}-Info.plist"

    bad_setting = t.build_configurations.reject { |c| c.build_settings['INFOPLIST_FILE'] == correct_path }
    assert bad_setting.empty?, "#{name} INFOPLIST_FILE migrated to '#{correct_path}'"

    group = proj9.main_group.find_subpath(name, false)
    assert group.files.none? { |f| f.path == legacy_path }, "#{name} stale '#{legacy_path}' reference removed"
    assert group.files.one? { |f| f.path == correct_path }, "#{name} exactly one '#{correct_path}' reference"
  end

  puts "\nAll push-on smoke tests passed.\n"
end

# ── Push off (Connect.PushEnabled=false → ACOUSTIC_PUSH_ENABLED=0) ───────────────
# No ConnectNSE/ConnectNCE target and no embed phase, but the plugin is still wired into the App target, and a
# second run, and a run with push on afterwards, behave.
Dir.mktmpdir('acoustic-smoke-push-off-') do |tmp|
  proj_path = File.join(tmp, 'App.xcodeproj')
  proj = Xcodeproj::Project.new(proj_path)
  app_target = proj.new_target(:application, 'App', :ios, '15.1')
  app_target.build_configurations.each { |c| c.build_settings['PRODUCT_BUNDLE_IDENTIFIER'] = BUNDLE_ID }
  proj.save

  env = {
    'ACOUSTIC_PROJECT_PATH'  => proj_path,
    'ACOUSTIC_APP_TARGET'    => 'App',
    'ACOUSTIC_APP_BUNDLE_ID' => BUNDLE_ID,
    'ACOUSTIC_SDK_VARIANT'   => VARIANT,
    'ACOUSTIC_PUSH_ENABLED'  => '0',
  }

  2.times do |n|
    puts "\nPush off, run #{n + 1}:"
    assert system(env, 'ruby', SCRIPT, exception: false), 'script exits 0'
    p2 = Xcodeproj::Project.open(proj_path)
    names = p2.targets.map(&:name)
    assert !names.include?('ConnectNSE') && !names.include?('ConnectNCE'), 'no ConnectNSE or ConnectNCE target'
    app = p2.targets.find { |t| t.name == 'App' }
    assert app.copy_files_build_phases.none? { |ph| ph.symbol_dst_subfolder_spec == :plug_ins }, 'no Embed Foundation Extensions phase'
    assert app.dependencies.none? { |d| %w[ConnectNSE ConnectNCE].include?(d.name) }, 'App depends on no extension'
    plugin_files = app.source_build_phase.files.map { |bf| bf.file_ref&.path.to_s }.select { |f| f.include?('ConnectPlugin.swift') }
    assert plugin_files.length == 1, 'ConnectPlugin.swift is in the Compile Sources of App exactly once'
  end

  puts "\nPush on again (the default):"
  assert system(env.merge('ACOUSTIC_PUSH_ENABLED' => '1'), 'ruby', SCRIPT, exception: false), 'script exits 0'
  p3 = Xcodeproj::Project.open(proj_path)
  assert %w[ConnectNSE ConnectNCE].all? { |n| p3.targets.any? { |t| t.name == n } }, 'the extension targets are added'

  # ── Flipping a project that has the extensions to push off ───────────────────
  # The extensions this project got a moment ago must go, completely: a target left behind fails the build (its xcframeworks
  # script phase names a file list the Pods no longer have).
  puts "\nPush off on a project that has the extensions:"
  assert system(env, 'ruby', SCRIPT, exception: false), 'script exits 0'
  p4 = Xcodeproj::Project.open(proj_path)
  assert p4.targets.none? { |t| %w[ConnectNSE ConnectNCE].include?(t.name) }, 'the extension targets are gone'
  app4 = p4.targets.find { |t| t.name == 'App' }
  assert app4.dependencies.none? { |d| d.name.to_s.include?('Connect') && d.name.to_s =~ /N[SC]E/ }, 'App depends on no extension'
  assert app4.copy_files_build_phases.none? { |ph| ph.symbol_dst_subfolder_spec == :plug_ins }, 'no embed phase is left, it was empty'
  assert p4.main_group.find_subpath('ConnectNSE', false).nil? && p4.main_group.find_subpath('ConnectNCE', false).nil?, 'the extension file groups are gone'
  leftovers = File.read(File.join(proj_path, 'project.pbxproj')).scan(/Connect(?:NSE|NCE)/).length
  assert leftovers.zero?, "project.pbxproj does not name ConnectNSE or ConnectNCE any more (found #{leftovers})"
  plugin_files = app4.source_build_phase.files.map { |bf| bf.file_ref&.path.to_s }.select { |f| f.include?('ConnectPlugin.swift') }
  assert plugin_files.length == 1, 'ConnectPlugin.swift is still in the Compile Sources of App, once'

end

# ── Web capture (ACOUSTIC_WEB_CAPTURE) ───────────────────────────────────────────
# ConnectWebEvents.swift is compiled into App; CONNECT_WEB_CAPTURE is on the App target only while the SDK has the web
# capture functions, the app's own conditions are kept, and nothing is written for an app without conditions and capture.
Dir.mktmpdir('acoustic-smoke-web-capture-') do |tmp|
  proj_path = File.join(tmp, 'App.xcodeproj')
  proj = Xcodeproj::Project.new(proj_path)
  app_target = proj.new_target(:application, 'App', :ios, '15.1')
  app_target.build_configurations.each do |c|
    c.build_settings['PRODUCT_BUNDLE_IDENTIFIER'] = BUNDLE_ID
    c.build_settings.delete('SWIFT_ACTIVE_COMPILATION_CONDITIONS')
  end
  debug = app_target.build_configurations.find { |c| c.name == 'Debug' }
  debug.build_settings['SWIFT_ACTIVE_COMPILATION_CONDITIONS'] = %w[DEBUG APP_FLAG]
  proj.save

  env = {
    'ACOUSTIC_PROJECT_PATH'  => proj_path,
    'ACOUSTIC_APP_TARGET'    => 'App',
    'ACOUSTIC_APP_BUNDLE_ID' => BUNDLE_ID,
    'ACOUSTIC_SDK_VARIANT'   => VARIANT,
    'ACOUSTIC_PUSH_ENABLED'  => '0',
  }
  conditions = lambda do |name|
    app = Xcodeproj::Project.open(proj_path).targets.find { |t| t.name == 'App' }
    app.build_configurations.find { |c| c.name == name }.build_settings['SWIFT_ACTIVE_COMPILATION_CONDITIONS']
  end

  puts "\nWeb capture off:"
  assert system(env, 'ruby', SCRIPT, exception: false), 'script exits 0'
  assert conditions.call('Debug') == 'DEBUG APP_FLAG', 'the app conditions are kept, without CONNECT_WEB_CAPTURE'
  assert conditions.call('Release').nil?, 'nothing is written where the app set no condition'
  app = Xcodeproj::Project.open(proj_path).targets.find { |t| t.name == 'App' }
  web = app.source_build_phase.files.map { |bf| bf.file_ref&.path.to_s }.select { |f| f.include?('ConnectWebEvents.swift') }
  assert web.length == 1, 'ConnectWebEvents.swift is in the Compile Sources of App exactly once'

  2.times do |n|
    puts "\nWeb capture on, run #{n + 1}:"
    assert system(env.merge('ACOUSTIC_WEB_CAPTURE' => '1'), 'ruby', SCRIPT, exception: false), 'script exits 0'
    assert conditions.call('Debug') == 'DEBUG APP_FLAG CONNECT_WEB_CAPTURE', 'CONNECT_WEB_CAPTURE is added once, after the app conditions, nothing else'
    assert conditions.call('Release') == '$(inherited) CONNECT_WEB_CAPTURE', 'CONNECT_WEB_CAPTURE is added with $(inherited)'
  end

  puts "\nWeb capture off again:"
  assert system(env, 'ruby', SCRIPT, exception: false), 'script exits 0'
  assert conditions.call('Debug') == 'DEBUG APP_FLAG', 'CONNECT_WEB_CAPTURE is taken out, the app conditions stay'
  assert conditions.call('Release') == '$(inherited)', 'CONNECT_WEB_CAPTURE is taken out'

  # ── Swift Package Manager path (cordova-ios 8) ──────────────────────────────
  # The plugin is a Swift package that compiles its own sources and links the SDK for the App target; the extensions link the Connect
  # product of the same package, which the project references, and get no xcframeworks phase.
  DEBUG_URL   = 'https://github.com/go-acoustic/ConnectDebug-SP.git'
  RELEASE_URL = 'https://github.com/go-acoustic/Connect-SP.git'
  spm_proj_path = File.join(tmp, 'spm', 'App.xcodeproj')
  FileUtils.mkdir_p(File.dirname(spm_proj_path))
  spm_proj = Xcodeproj::Project.new(spm_proj_path)
  spm_proj.new_target(:application, 'App', :ios, '15.1').build_configurations.each do |c|
    c.build_settings['PRODUCT_BUNDLE_IDENTIFIER'] = BUNDLE_ID
  end
  spm_proj.save
  spm_env = env.merge(
    'ACOUSTIC_PROJECT_PATH' => spm_proj_path,
    'ACOUSTIC_LINK_SDK' => 'spm',
    'ACOUSTIC_PUSH_ENABLED' => '1',
    'ACOUSTIC_WEB_CAPTURE' => '0',
    'ACOUSTIC_SDK_VARIANT' => 'ConnectDebug-SP',
    'ACOUSTIC_SDK_PACKAGE_URL' => DEBUG_URL,
    'ACOUSTIC_SDK_VERSION' => '2.2.35',
  )
  connect_references = lambda do |project|
    project.root_object.package_references.select { |r| r.respond_to?(:repositoryURL) && r.repositoryURL.to_s.include?('-SP') }
  end
  connect_dependencies = lambda do |target|
    target.package_product_dependencies.select { |d| d.product_name == 'Connect' }
  end

  2.times do |n|
    puts "\nSPM run #{n + 1}:"
    assert system(spm_env, 'ruby', SCRIPT, exception: false), 'script exits 0'
    project = Xcodeproj::Project.open(spm_proj_path)
    references = connect_references.call(project)
    assert references.length == 1, 'the project references one Connect package'
    assert references.first.repositoryURL == DEBUG_URL, 'it is ConnectDebug-SP'
    assert references.first.requirement == { 'kind' => 'upToNextMajorVersion', 'minimumVersion' => '2.2.35' }, 'it asks for 2.2.35 up to the next major'
    %w[ConnectNSE ConnectNCE].each do |name|
      t = project.targets.find { |x| x.name == name }
      deps = connect_dependencies.call(t)
      assert deps.length == 1 && deps.first.package == references.first, "#{name} depends on the Connect product exactly once"
      assert t.frameworks_build_phase.files.count { |bf| bf.product_ref == deps.first } == 1, "#{name} links that product exactly once"
      assert t.build_phases.none? { |p| p.respond_to?(:name) && p.name.to_s.include?('xcframeworks') }, "#{name} has no xcframeworks script phase"
    end
    app = project.targets.find { |t| t.name == 'App' }
    assert connect_dependencies.call(app).empty?, 'the App target links the SDK through the plugin package, not directly'
    assert PLUGIN_SOURCES.none? { |file| app.source_build_phase.files.any? { |bf| bf.file_ref&.path.to_s.end_with?(file) } },
           'the plugin sources are not in the Compile Sources of App'
  end

  puts "\nSPM, SDK variant switch ConnectDebug-SP -> Connect-SP:"
  release_env = spm_env.merge('ACOUSTIC_SDK_VARIANT' => 'Connect-SP', 'ACOUSTIC_SDK_PACKAGE_URL' => RELEASE_URL, 'ACOUSTIC_SDK_VERSION' => '2.3.4')
  assert system(release_env, 'ruby', SCRIPT, exception: false), 'script exits 0'
  project = Xcodeproj::Project.open(spm_proj_path)
  references = connect_references.call(project)
  assert references.length == 1 && references.first.repositoryURL == RELEASE_URL, 'the one reference now names Connect-SP'
  assert references.first.requirement['minimumVersion'] == '2.3.4', 'and asks for 2.3.4'
  %w[ConnectNSE ConnectNCE].each do |name|
    deps = connect_dependencies.call(project.targets.find { |x| x.name == name })
    assert deps.length == 1 && deps.first.package == references.first, "#{name} still links the Connect product exactly once"
  end

  puts "\nSPM, push off:"
  assert system(release_env.merge('ACOUSTIC_PUSH_ENABLED' => '0'), 'ruby', SCRIPT, exception: false), 'script exits 0'
  project = Xcodeproj::Project.open(spm_proj_path)
  assert connect_references.call(project).empty?, 'the project references no Connect package'
  assert project.targets.none? { |t| %w[ConnectNSE ConnectNCE].include?(t.name) }, 'there are no extension targets'

  # An app that references the Connect packages itself: both of them, and then only its own with push off.
  own_project = lambda do |name, urls|
    path = File.join(tmp, name, 'App.xcodeproj')
    FileUtils.mkdir_p(File.dirname(path))
    project = Xcodeproj::Project.new(path)
    app_target = project.new_target(:application, 'App', :ios, '15.1')
    app_target.build_configurations.each { |c| c.build_settings['PRODUCT_BUNDLE_IDENTIFIER'] = BUNDLE_ID }
    urls.each do |url|
      reference = project.new(Xcodeproj::Project::Object::XCRemoteSwiftPackageReference)
      reference.repositoryURL = url
      reference.requirement = { 'kind' => 'exactVersion', 'version' => '2.3.0' }
      project.root_object.package_references << reference
      dependency = project.new(Xcodeproj::Project::Object::XCSwiftPackageProductDependency)
      dependency.product_name = 'Connect'
      dependency.package = reference
      app_target.package_product_dependencies << dependency
      build_file = project.new(Xcodeproj::Project::Object::PBXBuildFile)
      build_file.product_ref = dependency
      app_target.frameworks_build_phase.files << build_file
    end
    project.save
    path
  end
  linked_connect = lambda do |target|
    target.frameworks_build_phase.files.count { |bf| bf.product_ref&.product_name == 'Connect' }
  end

  puts "\nSPM, an app that references both Connect packages:"
  both_path = own_project.call('both', [RELEASE_URL, DEBUG_URL])
  assert system(spm_env.merge('ACOUSTIC_PROJECT_PATH' => both_path), 'ruby', SCRIPT, exception: false), 'script exits 0'
  project = Xcodeproj::Project.open(both_path)
  references = connect_references.call(project)
  assert references.length == 1 && references.first.repositoryURL == DEBUG_URL, 'one reference stays, the plugin\'s'
  app = project.targets.find { |t| t.name == 'App' }
  assert connect_dependencies.call(app).length == 1 && linked_connect.call(app) == 1, 'App still links the Connect product, once'
  %w[ConnectNSE ConnectNCE].each do |name|
    assert linked_connect.call(project.targets.find { |t| t.name == name }) == 1, "#{name} links the Connect product once"
  end

  puts "\nSPM, push off in an app with its own Connect package:"
  own_path = own_project.call('own', [RELEASE_URL])
  assert system(spm_env.merge('ACOUSTIC_PROJECT_PATH' => own_path, 'ACOUSTIC_PUSH_ENABLED' => '0'), 'ruby', SCRIPT, exception: false), 'script exits 0'
  project = Xcodeproj::Project.open(own_path)
  app = project.targets.find { |t| t.name == 'App' }
  assert connect_references.call(project).length == 1, 'the app\'s own reference stays'
  assert connect_dependencies.call(app).length == 1 && !connect_dependencies.call(app).first.package.nil? && linked_connect.call(app) == 1,
         'App still links the Connect product of it'

  puts "\nAll smoke tests passed.\n"
end
