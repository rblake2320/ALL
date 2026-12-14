"""
Unreal Engine 5 look test: bring the exported Afterlife Lease room into the open level, light it with Lumen and take
the comparison picture. Run inside the Unreal Editor (Tools > Execute Python Script), see docs/UE5_LOOK_TEST.md.

    ROOM = path of room.glb from `node scripts/ue/export-room.mjs` (edit below or set AFTERLIFE_ROOM)

What it does, in order:
  1. Imports room.glb into the current level (walls, floors, furniture, the zombie, the game's camera and sun).
     Uses Interchange's scene import; if this engine version lacks it, it stops and says to use
     File > Import Into Level, then run the script again with IMPORT = False.
  2. Adds the lighting a Lumen scene needs: a sun (aimed like the game's), sky atmosphere, sky light, height fog, and
     an unbounded post-process volume with Lumen global illumination and reflections and a fixed exposure.
  3. Takes a 3200x1800 screenshot through the game's camera (Saved/Screenshots/ in the project).

Nothing here changes the game. Re-running it replaces the lighting actors it made (they carry the tag AfterlifeLook).
"""
import os

import unreal

ROOM = os.environ.get("AFTERLIFE_ROOM", r"C:\afterlife\ue\room.glb")
IMPORT = True
CONTENT_PATH = "/Game/AfterlifeRoom"
TAG = "AfterlifeLook"
SHOT = "afterlife_ue_room.png"
SHOT_SIZE = (3200, 1800)

actors = unreal.get_editor_subsystem(unreal.EditorActorSubsystem)
levels = unreal.get_editor_subsystem(unreal.LevelEditorSubsystem)


def log(msg):
    unreal.log("[afterlife] " + msg)


def import_room():
    if not os.path.isfile(ROOM):
        raise RuntimeError("room.glb not found at %s (set ROOM at the top of this script)" % ROOM)
    manager = unreal.InterchangeManager.get_interchange_manager_scripted()
    source = unreal.InterchangeManager.create_source_data(ROOM)
    params = unreal.ImportAssetParameters()
    params.is_automated = True
    params.replace_existing = True
    world = unreal.get_editor_subsystem(unreal.UnrealEditorSubsystem).get_editor_world()
    params.import_level = world.get_current_level() if hasattr(world, "get_current_level") else None
    ok = manager.import_scene(CONTENT_PATH, source, params)
    if not ok:
        raise RuntimeError("Interchange scene import failed")
    log("imported %s into the level" % ROOM)


def clear_previous():
    for a in actors.get_all_level_actors():
        if TAG in [str(t) for t in a.tags]:
            actors.destroy_actor(a)


def spawn(cls, label, location=unreal.Vector(0, 0, 0), rotation=unreal.Rotator(0, 0, 0)):
    a = actors.spawn_actor_from_class(cls, location, rotation)
    a.set_actor_label(label)
    a.tags = [TAG]
    return a


def find_imported(name_part, cls):
    for a in actors.get_all_level_actors():
        if isinstance(a, cls) and name_part.lower() in a.get_actor_label().lower():
            return a
    for a in actors.get_all_level_actors():
        if isinstance(a, cls) and TAG not in [str(t) for t in a.tags]:
            return a
    return None


def light_scene():
    clear_previous()
    game_sun = find_imported("GameSun", unreal.DirectionalLight)
    rot = game_sun.get_actor_rotation() if game_sun else unreal.Rotator(roll=0, pitch=-35, yaw=40)
    if game_sun:
        game_sun.set_actor_hidden_in_game(True)
        game_sun.get_component_by_class(unreal.LightComponentBase).set_visibility(False)
    sun = spawn(unreal.DirectionalLight, "Afterlife Sun", rotation=rot)
    sc = sun.get_component_by_class(unreal.DirectionalLightComponent)
    sc.set_editor_property("intensity", 8.0)  # lux, a late-afternoon sun
    sc.set_editor_property("light_color", unreal.Color(255, 236, 214, 255))
    sc.set_editor_property("atmosphere_sun_light", True)
    sc.set_editor_property("mobility", unreal.ComponentMobility.MOVABLE)
    spawn(unreal.SkyAtmosphere, "Afterlife Sky")
    sky = spawn(unreal.SkyLight, "Afterlife Sky Light")
    slc = sky.get_component_by_class(unreal.SkyLightComponent)
    slc.set_editor_property("real_time_capture", True)
    slc.set_editor_property("mobility", unreal.ComponentMobility.MOVABLE)
    fog = spawn(unreal.ExponentialHeightFog, "Afterlife Fog")
    fog.get_component_by_class(unreal.ExponentialHeightFogComponent).set_editor_property("fog_density", 0.01)
    ppv = spawn(unreal.PostProcessVolume, "Afterlife Post")
    ppv.set_editor_property("unbound", True)
    s = ppv.get_editor_property("settings")
    s.set_editor_property("override_dynamic_global_illumination_method", True)
    s.set_editor_property("dynamic_global_illumination_method", unreal.DynamicGlobalIlluminationMethod.LUMEN)
    s.set_editor_property("override_reflection_method", True)
    s.set_editor_property("reflection_method", unreal.ReflectionMethod.LUMEN)
    s.set_editor_property("override_auto_exposure_method", True)
    s.set_editor_property("auto_exposure_method", unreal.AutoExposureMethod.AEM_MANUAL)
    s.set_editor_property("override_auto_exposure_bias", True)
    s.set_editor_property("auto_exposure_bias", 10.0)
    ppv.set_editor_property("settings", s)
    log("lighting added (sun, sky atmosphere, sky light, fog, Lumen post-process)")


def screenshot():
    cam = find_imported("GameCamera", unreal.CameraActor)
    if not cam:
        log("no imported camera found; screenshot taken from the editor view instead")
    unreal.AutomationLibrary.take_high_res_screenshot(SHOT_SIZE[0], SHOT_SIZE[1], SHOT, camera=cam)
    log("screenshot requested: Saved/Screenshots/.../%s (it is written on the next frames)" % SHOT)


if IMPORT:
    try:
        import_room()
    except Exception as e:  # noqa: BLE001 - tell the person what to do instead
        unreal.log_error(
            "[afterlife] automatic import failed (%s). Use File > Import Into Level, pick room.glb, then set "
            "IMPORT = False at the top of this script and run it again." % e
        )
        raise
light_scene()
screenshot()
