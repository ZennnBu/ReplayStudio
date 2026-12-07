package com.aimvortex.replaystudio;

import com.sun.net.httpserver.HttpExchange;
import com.sun.net.httpserver.HttpServer;

import org.bukkit.Bukkit;
import org.bukkit.Chunk;
import org.bukkit.ChunkSnapshot;
import org.bukkit.block.BlockState;
import org.bukkit.block.Container;
import org.bukkit.block.Sign;
import org.bukkit.inventory.ItemStack;
import org.bukkit.Location;
import org.bukkit.scheduler.BukkitTask;
import org.bukkit.command.*;
import org.bukkit.entity.Entity;
import org.bukkit.entity.Player;
import org.bukkit.event.*;
import org.bukkit.event.block.BlockBreakEvent;
import org.bukkit.event.block.BlockPlaceEvent;
import org.bukkit.event.inventory.InventoryClickEvent;
import org.bukkit.event.inventory.InventoryDragEvent;
import org.bukkit.event.entity.EntityPickupItemEvent;
import org.bukkit.event.player.PlayerDropItemEvent;
import org.bukkit.event.player.PlayerInteractEvent;
import org.bukkit.event.player.PlayerInteractEntityEvent;
import org.bukkit.event.player.PlayerItemConsumeEvent;
import org.bukkit.event.player.PlayerItemHeldEvent;
import org.bukkit.event.player.PlayerSwapHandItemsEvent;
import org.bukkit.event.entity.EntityDamageByEntityEvent;
import org.bukkit.event.entity.EntityDeathEvent;
import org.bukkit.event.entity.PlayerDeathEvent;
import org.bukkit.event.player.PlayerQuitEvent;
import org.bukkit.plugin.java.JavaPlugin;

import java.io.BufferedWriter;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.InetSocketAddress;
import java.security.SecureRandom;
import java.nio.charset.StandardCharsets;
import java.nio.file.*;
import java.util.*;
import java.util.concurrent.*;
import java.util.stream.Stream;
import java.util.zip.ZipEntry;
import java.util.zip.ZipOutputStream;
import java.util.zip.ZipInputStream;

public final class ReplayStudio extends JavaPlugin implements Listener, CommandExecutor, TabCompleter {
    private final Map<UUID, Session> active = new ConcurrentHashMap<>();
    private ThreadPoolExecutor storageWorker;
    private Path replayRoot;
    private Path cloudRoot;
    private HttpServer downloadServer;
    private ExecutorService downloadExecutor;
    private final Map<String, Share> shares = new ConcurrentHashMap<>();
    private final SecureRandom secureRandom = new SecureRandom();

    @Override
    public void onEnable() {
        saveDefaultConfig();
        replayRoot = getDataFolder().toPath().resolve("replays");
        cloudRoot = getDataFolder().toPath().resolve("cloud-library");
        if (getConfig().getBoolean("cloud.enabled", false) && getConfig().getString("cloud.api-token", "").isBlank()) {
            byte[] tokenBytes = new byte[32]; secureRandom.nextBytes(tokenBytes);
            getConfig().set("cloud.api-token", Base64.getUrlEncoder().withoutPadding().encodeToString(tokenBytes));
            saveConfig();
            getLogger().warning("A cloud library API token was generated and saved in config.yml. Copy it into the ReplayStudio editor.");
        }
        int capacity = Math.max(256, getConfig().getInt("storage.writer-queue-capacity", 8192));
        storageWorker = new ThreadPoolExecutor(1, 1, 0L, TimeUnit.MILLISECONDS,
                new ArrayBlockingQueue<>(capacity), task -> {
                    Thread thread = new Thread(task, "ReplayStudio-Storage");
                    thread.setDaemon(true);
                    return thread;
                }, new ThreadPoolExecutor.AbortPolicy());

        getServer().getPluginManager().registerEvents(this, this);
        bind("replay");
        bind("replaystudio");
        startDownloadServer();
        long interval = Math.max(1L, getConfig().getLong("recording.sample-interval-ticks", 2L));
        Bukkit.getScheduler().runTaskTimer(this, this::samplePlayers, interval, interval);
        getLogger().info("ReplayStudio 0.1.0 enabled.");
    }

    private void bind(String name) {
        PluginCommand command = getCommand(name);
        if (command != null) {
            command.setExecutor(this);
            command.setTabCompleter(this);
        }
    }

    @Override
    public void onDisable() {
        if (downloadServer != null) downloadServer.stop(0);
        if (downloadExecutor != null) downloadExecutor.shutdownNow();
        shares.clear();
        for (UUID id : List.copyOf(active.keySet())) stopRecording(id);
        if (storageWorker != null) {
            storageWorker.shutdown();
            try {
                if (!storageWorker.awaitTermination(4, TimeUnit.SECONDS)) storageWorker.shutdownNow();
            } catch (InterruptedException exception) {
                Thread.currentThread().interrupt();
                storageWorker.shutdownNow();
            }
        }
    }

    private boolean startRecording(Player player) {
        UUID owner = player.getUniqueId();
        if (active.containsKey(owner)) return false;
        String id = "rs-" + System.currentTimeMillis() + "-" + UUID.randomUUID().toString().substring(0, 8);
        Location origin = player.getLocation();
        Session session = new Session(id, owner, player.getName(), player.getWorld().getName(),
                origin.getX(), origin.getY(), origin.getZ(), System.currentTimeMillis(),
                replayRoot.resolve(owner.toString()).resolve(id));
        active.put(owner, session);
        if (!queue(session, () -> {
            Files.createDirectories(session.directory);
            session.writer = Files.newBufferedWriter(session.directory.resolve("events.ndjson"),
                    StandardCharsets.UTF_8, StandardOpenOption.CREATE, StandardOpenOption.APPEND);
            writeManifest(session, "RECORDING");
        })) {
            active.remove(owner);
            return false;
        }
        snapshotNearbyBlocks(player, session);
        record(player, "record_start", position(player.getLocation()));
        return true;
    }

    private boolean stopRecording(UUID owner) {
        Session session = active.remove(owner);
        if (session == null) return false;
        session.recording = false;
        if (session.snapshotTask != null) {
            session.snapshotTask.cancel();
            session.snapshotTask = null;
        }
        return queue(session, () -> {
            if (session.writer != null) {
                session.writer.flush();
                session.writer.close();
                session.writer = null;
            }
            session.stoppedAt = System.currentTimeMillis();
            writeManifest(session, "COMPLETE");
        });
    }

    /**
     * Captures only chunks that Paper has already sent to this player.
     * It never calls World#getChunkAt and therefore never force-loads chunks.
     * Chunk snapshots are copied on the server thread, then scanned by the
     * single storage worker because ChunkSnapshot is thread-safe.
     */
    private void snapshotNearbyBlocks(Player player, Session session) {
        // Re-scan the client's currently sent chunks periodically. This discovers
        // chunks as the player moves without asking Paper to load any new chunks.
        if (!session.recording || session.snapshotTask != null) return;

        int clientDistance = Math.max(2, Math.min(32, player.getClientViewDistance()));
        int sendDistance = player.getSendViewDistance();
        if (sendDistance > 0) clientDistance = Math.min(clientDistance, sendDistance);

        int playerChunkX = player.getLocation().getBlockX() >> 4;
        int playerChunkZ = player.getLocation().getBlockZ() >> 4;
        List<Chunk> visibleChunks = new ArrayList<>();
        for (Chunk chunk : player.getSentChunks()) {
            if (!chunk.getWorld().equals(player.getWorld())) continue;
            int dx = Math.abs(chunk.getX() - playerChunkX);
            int dz = Math.abs(chunk.getZ() - playerChunkZ);
            if (dx > clientDistance || dz > clientDistance) continue;
            String key = chunk.getWorld().getName() + ":" + chunk.getX() + ":" + chunk.getZ();
            if (!session.snapshotChunkKeys.contains(key)) visibleChunks.add(chunk);
        }

        visibleChunks.sort(Comparator.comparingLong(chunk -> {
            long dx = (long) chunk.getX() - playerChunkX;
            long dz = (long) chunk.getZ() - playerChunkZ;
            return dx * dx + dz * dz;
        }));

        if (visibleChunks.isEmpty()) return;
        final Iterator<Chunk> iterator = visibleChunks.iterator();
        int chunksPerTick = Math.max(1, Math.min(4,
                getConfig().getInt("recording.snapshot-chunks-per-tick", 1)));
        session.snapshotChunksTotal += visibleChunks.size();
        session.snapshotTask = Bukkit.getScheduler().runTaskTimer(this, () -> {
            if (!session.recording || !iterator.hasNext()) {
                if (session.snapshotTask != null) session.snapshotTask.cancel();
                session.snapshotTask = null;
                return;
            }
            for (int i = 0; i < chunksPerTick && iterator.hasNext(); i++) {
                Chunk chunk = iterator.next();
                if (!chunk.getWorld().isChunkLoaded(chunk.getX(), chunk.getZ())) continue;
                String key = chunk.getWorld().getName() + ":" + chunk.getX() + ":" + chunk.getZ();
                if (!session.snapshotChunkKeys.add(key)) continue;

                ChunkSnapshot snapshot = chunk.getChunkSnapshot();
                List<String> tileEntityLines = serializeTileEntities(chunk.getTileEntities());
                int minY = chunk.getWorld().getMinHeight();
                int maxY = chunk.getWorld().getMaxHeight();
                if (!queue(session, () -> writeChunkSnapshot(session, snapshot, minY, maxY, tileEntityLines))) {
                    session.snapshotChunkKeys.remove(key);
                }
            }
            if (!iterator.hasNext()) {
                if (session.snapshotTask != null) session.snapshotTask.cancel();
                session.snapshotTask = null;
            }
        }, 1L, 1L);
    }

    private void writeChunkSnapshot(Session session, ChunkSnapshot snapshot, int minY, int maxY, List<String> tileEntityLines)
            throws IOException {
        if (session.writer == null) return;
        int baseX = snapshot.getX() << 4;
        int baseZ = snapshot.getZ() << 4;
        String worldName = snapshot.getWorldName();
        for (int y = minY; y < maxY; y++) {
            for (int x = 0; x < 16; x++) {
                for (int z = 0; z < 16; z++) {
                    var blockData = snapshot.getBlockData(x, y, z);
                    var material = blockData.getMaterial();
                    if (material.isAir()) continue;
                    String data = "{\"world\":" + quote(worldName) +
                            ",\"x\":" + (baseX + x) + ",\"y\":" + y +
                            ",\"z\":" + (baseZ + z) +
                            ",\"material\":" + quote(material.name()) +
                            ",\"block_data\":" + quote(blockData.getAsString()) +
                            ",\"chunk_x\":" + snapshot.getX() +
                            ",\"chunk_z\":" + snapshot.getZ() + "}";
                    long timestamp = System.currentTimeMillis();
                    long elapsed = Math.max(0L, timestamp - session.startedAt);
                    String line = "{\"t\":" + elapsed + ",\"timestamp_ms\":" + timestamp +
                            ",\"type\":\"world_snapshot_block\",\"data\":" + data + "}";
                    session.writer.write(line);
                    session.writer.newLine();
                    session.eventCount++;
                }
            }
        }
        for (String tileData : tileEntityLines) {
            long timestamp = System.currentTimeMillis();
            long elapsed = Math.max(0L, timestamp - session.startedAt);
            session.writer.write("{\"t\":" + elapsed + ",\"timestamp_ms\":" + timestamp +
                    ",\"type\":\"block_entity_snapshot\",\"data\":" + tileData + "}");
            session.writer.newLine(); session.eventCount++;
        }
        int flushEvery = Math.max(1, getConfig().getInt("storage.flush-every-events", 20));
        session.writer.flush();
        session.snapshotChunksCompleted++;
    }

    private List<String> serializeTileEntities(BlockState[] states) {
        List<String> records = new ArrayList<>();
        for (BlockState state : states) {
            StringBuilder json = new StringBuilder("{");
            json.append("\"world\":").append(quote(state.getWorld().getName()))
                    .append(",\"x\":").append(state.getX()).append(",\"y\":").append(state.getY())
                    .append(",\"z\":").append(state.getZ())
                    .append(",\"material\":").append(quote(state.getType().name()));
            if (state instanceof Sign sign) {
                json.append(",\"kind\":\"sign\",\"lines\":[");
                String[] lines = sign.getLines();
                for (int i = 0; i < lines.length; i++) {
                    if (i > 0) json.append(',');
                    json.append(quote(lines[i]));
                }
                json.append(']');
            }
            if (state instanceof Container container) {
                json.append(",\"kind\":\"container\",\"items\":[");
                boolean first = true;
                var inventory = container.getInventory();
                for (int slot = 0; slot < inventory.getSize(); slot++) {
                    ItemStack item = inventory.getItem(slot);
                    if (item == null || item.getType().isAir()) continue;
                    if (!first) json.append(',');
                    first = false;
                    String displayName = item.hasItemMeta() ? item.getItemMeta().getDisplayName() : "";
                    json.append("{\"slot\":").append(slot)
                            .append(",\"material\":").append(quote(item.getType().name()))
                            .append(",\"amount\":").append(item.getAmount())
                            .append(",\"display_name\":").append(quote(displayName)).append('}');
                }
                json.append(']');
            }
            json.append('}');
            records.add(json.toString());
        }
        return List.copyOf(records);
    }

    private void samplePlayers() {
        if (active.isEmpty()) return;
        long maxSeconds = getConfig().getLong("recording.max-duration-seconds", 3600L);
        for (Session session : List.copyOf(active.values())) {
            if (!session.recording || session.paused) continue;
            if (maxSeconds > 0 && System.currentTimeMillis() - session.startedAt >= maxSeconds * 1000L) {
                stopRecording(session.owner);
                Player player = Bukkit.getPlayer(session.owner);
                if (player != null) player.sendMessage(prefix() + "§eMaximum recording duration reached.");
                continue;
            }
            Player player = Bukkit.getPlayer(session.owner);
            if (player == null) {
                stopRecording(session.owner);
                continue;
            }
            record(player, "player_sample", playerSample(player));
            session.entitySampleCounter++;
            int entityInterval = Math.max(1, getConfig().getInt("recording.entity-sample-interval-ticks", 10));
            int schedulerInterval = Math.max(1, getConfig().getInt("recording.sample-interval-ticks", 2));
            int entityEveryRuns = Math.max(1, (int) Math.ceil(entityInterval / (double) schedulerInterval));
            if (session.entitySampleCounter % entityEveryRuns == 0) sampleNearbyEntities(session, player);
            if (session.entitySampleCounter % 10 == 0) snapshotNearbyBlocks(player, session);
        }
    }

    private void sampleNearbyEntities(Session session, Player player) {
        Set<UUID> seen = new HashSet<>();
        Location origin = player.getLocation();
        int horizontal = Math.max(8, Math.min(48, getConfig().getInt("recording.entity-horizontal-radius", 24)));
        int vertical = Math.max(8, Math.min(32, getConfig().getInt("recording.entity-vertical-radius", 16)));
        for (Entity entity : player.getWorld().getNearbyEntities(origin, horizontal, vertical, horizontal)) {
            UUID id = entity.getUniqueId();
            seen.add(id);
            Location at = entity.getLocation();
            String data = "{\"uuid\":" + quote(id.toString()) +
                    ",\"type\":" + quote(entity.getType().name()) +
                    ",\"world\":" + quote(at.getWorld().getName()) +
                    ",\"x\":" + at.getX() + ",\"y\":" + at.getY() + ",\"z\":" + at.getZ() +
                    ",\"yaw\":" + at.getYaw() + ",\"pitch\":" + at.getPitch() +
                    ",\"name\":" + quote(entity.getCustomName()) +
                    ",\"vx\":" + entity.getVelocity().getX() + ",\"vy\":" + entity.getVelocity().getY() +
                    ",\"vz\":" + entity.getVelocity().getZ() +
                    ",\"living\":" + (entity instanceof org.bukkit.entity.LivingEntity) +
                    ",\"health\":" + (entity instanceof org.bukkit.entity.LivingEntity living ? living.getHealth() : -1) +
                    ",\"equipment\":" + entityEquipmentJson(entity) +
                    ",\"pose\":" + quote(entity instanceof org.bukkit.entity.LivingEntity living ? living.getPose().name() : "STANDING") +
                    ",\"gliding\":" + (entity instanceof org.bukkit.entity.LivingEntity living && living.isGliding()) +
                    ",\"swimming\":" + (entity instanceof org.bukkit.entity.LivingEntity living && living.isSwimming()) + "}";
            if (session.trackedEntities.add(id)) append(session, "entity_spawn", data);
            append(session, "entity_sample", data);
        }
        for (UUID old : Set.copyOf(session.trackedEntities)) {
            if (!seen.contains(old)) {
                append(session, "entity_remove", "{\"uuid\":" + quote(old.toString()) + "}");
                session.trackedEntities.remove(old);
            }
        }
    }

    private static String entityEquipmentJson(Entity entity) {
        if (!(entity instanceof org.bukkit.entity.LivingEntity living) || living.getEquipment() == null) return "{}";
        StringBuilder json = new StringBuilder("{");
        org.bukkit.inventory.EquipmentSlot[] slots = {
                org.bukkit.inventory.EquipmentSlot.HAND, org.bukkit.inventory.EquipmentSlot.OFF_HAND,
                org.bukkit.inventory.EquipmentSlot.HEAD, org.bukkit.inventory.EquipmentSlot.CHEST,
                org.bukkit.inventory.EquipmentSlot.LEGS, org.bukkit.inventory.EquipmentSlot.FEET
        };
        boolean first = true;
        for (org.bukkit.inventory.EquipmentSlot slot : slots) {
            org.bukkit.inventory.ItemStack item = living.getEquipment().getItem(slot);
            if (item == null || item.getType().isAir()) continue;
            if (!first) json.append(',');
            first = false;
            json.append(quote(slot.name())).append(":{\"material\":")
                    .append(quote(item.getType().name())).append(",\"amount\":")
                    .append(item.getAmount()).append('}');
        }
        return json.append('}').toString();
    }

    @EventHandler
    public void onEntityDeath(EntityDeathEvent event) {
        UUID id = event.getEntity().getUniqueId();
        for (Session session : active.values()) {
            if (session.trackedEntities.remove(id)) {
                append(session, "entity_remove", "{\"uuid\":" + quote(id.toString()) + "}");
            }
        }
    }

    private void record(Player player, String type, String data) {
        Session session = active.get(player.getUniqueId());
        if (session == null || !session.recording || session.paused) return;
        append(session, type, data);
    }

    private void append(Session session, String type, String data) {
        long timestamp = System.currentTimeMillis();
        long elapsed = Math.max(0L, timestamp - session.startedAt);
        String line = "{\"t\":" + elapsed + ",\"timestamp_ms\":" + timestamp +
                ",\"type\":" + quote(type) + ",\"data\":" + data + "}";
        session.eventCount++;
        queue(session, () -> {
            if (session.writer == null) return;
            session.writer.write(line);
            session.writer.newLine();
            int flushEvery = Math.max(1, getConfig().getInt("storage.flush-every-events", 20));
            if (session.eventCount % flushEvery == 0) session.writer.flush();
        });
    }

    private boolean queue(Session session, IoTask task) {
        try {
            storageWorker.execute(() -> {
                try { task.run(); }
                catch (IOException exception) {
                    getLogger().severe("Replay storage error (" + session.id + "): " + exception.getMessage());
                }
            });
            return true;
        } catch (RejectedExecutionException exception) {
            session.droppedEvents++;
            return false;
        }
    }

    private void writeManifest(Session s, String status) throws IOException {
        long end = s.stoppedAt > 0 ? s.stoppedAt : System.currentTimeMillis();
        String json = "{\n" +
                "  \"format\": \"replaystudio\",\n" +
                "  \"schema_version\": 2,\n" +
                "  \"replay_id\": " + quote(s.id) + ",\n" +
                "  \"owner_uuid\": " + quote(s.owner.toString()) + ",\n" +
                "  \"owner_name\": " + quote(s.ownerName) + ",\n" +
                "  \"world\": " + quote(s.worldName) + ",\n" +
                "  \"origin_x\": " + s.originX + ",\n" +
                "  \"origin_y\": " + s.originY + ",\n" +
                "  \"origin_z\": " + s.originZ + ",\n" +
                "  \"started_at\": " + s.startedAt + ",\n" +
                "  \"stopped_at\": " + s.stoppedAt + ",\n" +
                "  \"duration_ms\": " + Math.max(0L, end - s.startedAt) + ",\n" +
                "  \"event_count\": " + s.eventCount + ",\n" +
                "  \"dropped_events\": " + s.droppedEvents + ",\n" +
                "  \"status\": " + quote(status) + "\n}\n";
        Path temp = s.directory.resolve("manifest.json.tmp");
        Path target = s.directory.resolve("manifest.json");
        Files.writeString(temp, json, StandardCharsets.UTF_8);
        try {
            Files.move(temp, target, StandardCopyOption.REPLACE_EXISTING, StandardCopyOption.ATOMIC_MOVE);
        } catch (IOException unsupported) {
            Files.move(temp, target, StandardCopyOption.REPLACE_EXISTING);
        }
    }

    private static String playerSample(Player player) {
        Location l = player.getLocation();
        return "{\"world\":" + quote(l.getWorld().getName()) + ",\"x\":" + l.getX() +
                ",\"y\":" + l.getY() + ",\"z\":" + l.getZ() +
                ",\"yaw\":" + l.getYaw() + ",\"pitch\":" + l.getPitch() +
                ",\"health\":" + player.getHealth() + ",\"food\":" + player.getFoodLevel() +
                ",\"sprinting\":" + player.isSprinting() + ",\"sneaking\":" + player.isSneaking() +
                ",\"on_ground\":" + player.isOnGround() + ",\"held_item\":" + quote(player.getInventory().getItemInMainHand().getType().name()) +
                ",\"offhand_item\":" + quote(player.getInventory().getItemInOffHand().getType().name()) +
                ",\"helmet\":" + quote(player.getInventory().getHelmet() == null ? "AIR" : player.getInventory().getHelmet().getType().name()) +
                ",\"chestplate\":" + quote(player.getInventory().getChestplate() == null ? "AIR" : player.getInventory().getChestplate().getType().name()) +
                ",\"leggings\":" + quote(player.getInventory().getLeggings() == null ? "AIR" : player.getInventory().getLeggings().getType().name()) +
                ",\"boots\":" + quote(player.getInventory().getBoots() == null ? "AIR" : player.getInventory().getBoots().getType().name()) +
                ",\"equipment\":" + entityEquipmentJson(player) +
                ",\"pose\":" + quote(player.getPose().name()) +
                ",\"swimming\":" + player.isSwimming() + ",\"gliding\":" + player.isGliding() + "}";
    }

    private static String position(Location l) {
        return "{\"world\":" + quote(l.getWorld().getName()) + ",\"x\":" + l.getX() +
                ",\"y\":" + l.getY() + ",\"z\":" + l.getZ() +
                ",\"yaw\":" + l.getYaw() + ",\"pitch\":" + l.getPitch() + "}";
    }

    private static String quote(String value) {
        if (value == null) return "null";
        StringBuilder out = new StringBuilder("\"");
        for (char c : value.toCharArray()) {
            switch (c) {
                case '"' -> out.append("\\\"");
                case '\\' -> out.append("\\\\");
                case '\n' -> out.append("\\n");
                case '\r' -> out.append("\\r");
                case '\t' -> out.append("\\t");
                default -> { if (c < 0x20) out.append(String.format("\\u%04x", (int)c)); else out.append(c); }
            }
        }
        return out.append('"').toString();
    }

    @EventHandler(ignoreCancelled = true)
    public void onBlockBreak(BlockBreakEvent e) {
        var b = e.getBlock();
        record(e.getPlayer(), "block_break", "{\"world\":" + quote(b.getWorld().getName()) +
                ",\"x\":" + b.getX() + ",\"y\":" + b.getY() + ",\"z\":" + b.getZ() +
                ",\"material\":" + quote(b.getType().name()) +
                ",\"block_data\":" + quote(b.getBlockData().getAsString()) + "}");
    }

    @EventHandler(ignoreCancelled = true)
    public void onBlockPlace(BlockPlaceEvent e) {
        var b = e.getBlockPlaced();
        record(e.getPlayer(), "block_place", "{\"world\":" + quote(b.getWorld().getName()) +
                ",\"x\":" + b.getX() + ",\"y\":" + b.getY() + ",\"z\":" + b.getZ() +
                ",\"material\":" + quote(b.getType().name()) +
                ",\"block_data\":" + quote(b.getBlockData().getAsString()) + "}");
    }

    @EventHandler(ignoreCancelled = true)
    public void onDamage(EntityDamageByEntityEvent e) {
        Entity a = e.getDamager();
        Entity v = e.getEntity();
        Player owner = a instanceof Player p ? p : v instanceof Player p ? p : null;
        if (owner != null) record(owner, "entity_damage", "{\"damager\":" + quote(a.getType().name()) +
                ",\"victim\":" + quote(v.getType().name()) + ",\"damage\":" + e.getFinalDamage() + "}");
    }

    private String inventorySnapshot(Player player) {
        StringBuilder json = new StringBuilder("{\"items\":[");
        var contents = player.getInventory().getContents();
        boolean first = true;
        for (int slot = 0; slot < contents.length; slot++) {
            var item = contents[slot];
            if (item == null || item.getType().isAir()) continue;
            if (!first) json.append(',');
            first = false;
            json.append("{\"slot\":").append(slot)
                    .append(",\"material\":").append(quote(item.getType().name()))
                    .append(",\"amount\":").append(item.getAmount()).append('}');
        }
        return json.append("]}").toString();
    }

    @EventHandler(ignoreCancelled = true)
    public void onInventoryClick(InventoryClickEvent e) {
        if (e.getWhoClicked() instanceof Player player && e.getClickedInventory() != null)
            Bukkit.getScheduler().runTask(this, () -> record(player, "inventory_change", inventorySnapshot(player)));
    }

    @EventHandler(ignoreCancelled = true)
    public void onInventoryDrag(InventoryDragEvent e) {
        if (e.getWhoClicked() instanceof Player player)
            Bukkit.getScheduler().runTask(this, () -> record(player, "inventory_change", inventorySnapshot(player)));
    }

    @EventHandler
    public void onHeldSlot(PlayerItemHeldEvent e) {
        record(e.getPlayer(), "held_slot_change", "{\"from\":" + e.getPreviousSlot() + ",\"to\":" + e.getNewSlot() + "}");
    }

    @EventHandler
    public void onSwapHands(PlayerSwapHandItemsEvent e) {
        record(e.getPlayer(), "hand_swap", "{\"main\":" + quote(e.getMainHandItem().getType().name()) +
                ",\"offhand\":" + quote(e.getOffHandItem().getType().name()) + "}");
    }

    @EventHandler
    public void onItemConsume(PlayerItemConsumeEvent e) {
        record(e.getPlayer(), "item_consume", "{\"item\":" + quote(e.getItem().getType().name()) + "}");
    }

    @EventHandler
    public void onDrop(PlayerDropItemEvent e) {
        var item = e.getItemDrop().getItemStack();
        record(e.getPlayer(), "item_drop", "{\"item\":" + quote(item.getType().name()) + ",\"amount\":" + item.getAmount() + "}");
    }

    @EventHandler
    public void onPickup(EntityPickupItemEvent e) {
        if (e.getEntity() instanceof Player player) {
            var item = e.getItem().getItemStack();
            record(player, "item_pickup", "{\"item\":" + quote(item.getType().name()) + ",\"amount\":" + item.getAmount() + "}");
        }
    }

    @EventHandler
    public void onInteract(PlayerInteractEvent e) {
        if (e.getItem() != null && !e.getItem().getType().isAir())
            record(e.getPlayer(), "item_use", "{\"action\":" + quote(e.getAction().name()) +
                    ",\"item\":" + quote(e.getItem().getType().name()) + "}");
    }

    @EventHandler
    public void onInteractEntity(PlayerInteractEntityEvent e) {
        record(e.getPlayer(), "entity_interact", "{\"entity\":" + quote(e.getRightClicked().getType().name()) +
                ",\"uuid\":" + quote(e.getRightClicked().getUniqueId().toString()) + "}");
    }

    @EventHandler
    public void onDeath(PlayerDeathEvent e) {
        record(e.getEntity(), "player_death", "{\"player\":" + quote(e.getEntity().getName()) + "}");
    }

    @EventHandler
    public void onQuit(PlayerQuitEvent e) {
        stopRecording(e.getPlayer().getUniqueId());
    }

    private void startDownloadServer() {
        if (!getConfig().getBoolean("download.enabled", false) && !getConfig().getBoolean("cloud.enabled", false)) return;
        try {
            String bindAddress = getConfig().getString("download.bind-address", "0.0.0.0");
            int port = Math.max(1024, Math.min(65535, getConfig().getInt("download.port", 8765)));
            downloadServer = HttpServer.create(new InetSocketAddress(bindAddress, port), 0);
            if (getConfig().getBoolean("download.enabled", false)) downloadServer.createContext("/replay/", this::handleDownload);
            if (getConfig().getBoolean("cloud.enabled", false)) downloadServer.createContext("/api/replays", this::handleCloudLibrary);
            downloadExecutor = Executors.newFixedThreadPool(2, task -> {
                Thread thread = new Thread(task, "ReplayStudio-Download");
                thread.setDaemon(true);
                return thread;
            });
            downloadServer.setExecutor(downloadExecutor);
            downloadServer.start();
            getLogger().info("Replay download endpoint listening on " + bindAddress + ":" + port);
        } catch (IOException exception) {
            getLogger().severe("Could not start replay download endpoint: " + exception.getMessage());
        }
    }

    private void handleDownload(HttpExchange exchange) throws IOException {
        if (!"GET".equalsIgnoreCase(exchange.getRequestMethod())) {
            exchange.getResponseHeaders().set("Allow", "GET");
            sendHttpText(exchange, 405, "Method not allowed");
            return;
        }
        String path = exchange.getRequestURI().getPath();
        String token = path.substring("/replay/".length());
        if (!token.matches("[A-Za-z0-9_-]{32,64}")) {
            sendHttpText(exchange, 404, "Not found");
            return;
        }
        Share share = shares.get(token);
        if (share == null || share.expiresAt < System.currentTimeMillis()) {
            shares.remove(token);
            sendHttpText(exchange, 404, "This replay link is invalid or expired.");
            return;
        }
        Path manifest = share.directory.resolve("manifest.json");
        Path events = share.directory.resolve("events.ndjson");
        if (!Files.isRegularFile(manifest) || !Files.isRegularFile(events)) {
            sendHttpText(exchange, 404, "Replay files are unavailable.");
            return;
        }
        exchange.getResponseHeaders().set("Content-Type", "application/zip");
        exchange.getResponseHeaders().set("Content-Disposition", "attachment; filename=\"ReplayStudio-" + share.id + ".zip\"");
        exchange.getResponseHeaders().set("Cache-Control", "no-store, max-age=0");
        exchange.getResponseHeaders().set("X-Content-Type-Options", "nosniff");
        exchange.sendResponseHeaders(200, 0);
        try (ZipOutputStream zip = new ZipOutputStream(exchange.getResponseBody())) {
            addZipEntry(zip, manifest, "manifest.json");
            addZipEntry(zip, events, "events.ndjson");
            Path displayName = share.directory.resolve("display_name.txt");
            if (Files.isRegularFile(displayName)) addZipEntry(zip, displayName, "display_name.txt");
        } catch (IOException exception) {
            getLogger().warning("Replay download interrupted: " + exception.getMessage());
        } finally {
            exchange.close();
        }
    }

    private void handleCloudLibrary(HttpExchange exchange) throws IOException {
        String origin = exchange.getRequestHeaders().getFirst("Origin");
        List<String> allowed = getConfig().getStringList("cloud.allowed-origins");
        if (origin != null && !allowed.contains(origin)) { sendHttpText(exchange, 403, "Origin not allowed"); return; }
        if (origin != null) {
            exchange.getResponseHeaders().set("Access-Control-Allow-Origin", origin);
            exchange.getResponseHeaders().set("Vary", "Origin");
            exchange.getResponseHeaders().set("Access-Control-Allow-Methods", "GET, POST, DELETE, OPTIONS");
            exchange.getResponseHeaders().set("Access-Control-Allow-Headers", "Authorization, Content-Type, X-Replay-Filename");
            exchange.getResponseHeaders().set("Access-Control-Max-Age", "600");
        }
        if ("OPTIONS".equalsIgnoreCase(exchange.getRequestMethod())) {
            exchange.sendResponseHeaders(204, -1); exchange.close(); return;
        }
        String expected = getConfig().getString("cloud.api-token", "");
        String supplied = exchange.getRequestHeaders().getFirst("Authorization");
        if (expected.isBlank() || supplied == null || !java.security.MessageDigest.isEqual(
                expected.getBytes(StandardCharsets.UTF_8), supplied.replaceFirst("(?i)^Bearer\\s+", "").getBytes(StandardCharsets.UTF_8))) {
            sendHttpText(exchange, 401, "Unauthorized"); return;
        }
        String path = exchange.getRequestURI().getPath();
        String suffix = path.length() <= "/api/replays".length() ? "" : path.substring("/api/replays".length());
        if (suffix.isEmpty() || "/".equals(suffix)) {
            if ("GET".equalsIgnoreCase(exchange.getRequestMethod())) { listCloudReplays(exchange); return; }
            if ("POST".equalsIgnoreCase(exchange.getRequestMethod())) { uploadCloudReplay(exchange); return; }
            exchange.getResponseHeaders().set("Allow", "GET, POST, OPTIONS");
            sendHttpText(exchange, 405, "Method not allowed"); return;
        }
        String[] parts = suffix.split("/");
        if (parts.length == 3 && "download".equals(parts[2]) && "GET".equalsIgnoreCase(exchange.getRequestMethod())) {
            downloadCloudReplay(exchange, parts[1]); return;
        }
        if (parts.length == 2 && "DELETE".equalsIgnoreCase(exchange.getRequestMethod())) {
            deleteCloudReplay(exchange, parts[1]); return;
        }
        sendHttpText(exchange, 404, "Not found");
    }

    private void listCloudReplays(HttpExchange exchange) throws IOException {
        Files.createDirectories(cloudRoot);
        List<String> rows = new ArrayList<>();
        try (Stream<Path> paths = Files.list(cloudRoot)) {
            for (Path dir : paths.filter(Files::isDirectory).toList()) {
                String id = dir.getFileName().toString();
                if (!id.matches("cloud-[0-9]{10,}-[a-f0-9]{8}")) continue;
                Path manifest = dir.resolve("manifest.json");
                if (!Files.isRegularFile(manifest) || !Files.isRegularFile(dir.resolve("events.ndjson"))) continue;
                String name = id;
                Path display = dir.resolve("display_name.txt");
                if (Files.isRegularFile(display)) name = Files.readString(display, StandardCharsets.UTF_8).replaceAll("[\\r\\n]", "");
                rows.add("{\"id\":" + quote(id) + ",\"name\":" + quote(name) +
                        ",\"filename\":" + quote("ReplayStudio-" + id + ".zip") + "}");
            }
        }
        rows.sort(Comparator.reverseOrder());
        sendHttpJson(exchange, 200, "{\"replays\":[" + String.join(",", rows) + "]}");
    }

    private void uploadCloudReplay(HttpExchange exchange) throws IOException {
        long maxBytes = Math.max(1, getConfig().getLong("cloud.max-upload-mb", 256)) * 1024L * 1024L;
        Path temp = getDataFolder().toPath().resolve("cloud-upload-" + UUID.randomUUID() + ".zip");
        try {
            long received = copyLimited(exchange.getRequestBody(), temp, maxBytes);
            if (received < 1) { sendHttpText(exchange, 400, "Empty upload"); return; }
            String id = "cloud-" + System.currentTimeMillis() + "-" + UUID.randomUUID().toString().substring(0, 8);
            Path target = cloudRoot.resolve(id);
            Files.createDirectories(target);
            Set<String> allowedEntries = Set.of("manifest.json", "events.ndjson", "client-events.ndjson", "display_name.txt");
            long extracted = 0;
            try (ZipInputStream zip = new ZipInputStream(Files.newInputStream(temp), StandardCharsets.UTF_8)) {
                ZipEntry entry;
                while ((entry = zip.getNextEntry()) != null) {
                    String name = entry.getName();
                    if (entry.isDirectory()) continue;
                    if (!allowedEntries.contains(name)) throw new IOException("Unsupported replay ZIP entry: " + name);
                    Path out = target.resolve(name).normalize();
                    if (!out.getParent().equals(target)) throw new IOException("Invalid ZIP entry path");
                    extracted += copyLimited(zip, out, maxBytes - extracted);
                    zip.closeEntry();
                }
            } catch (Exception exception) {
                deleteCloudDirectory(target);
                sendHttpText(exchange, 400, "Invalid replay ZIP: " + exception.getMessage());
                return;
            }
            if (!Files.isRegularFile(target.resolve("manifest.json")) || !Files.isRegularFile(target.resolve("events.ndjson"))) {
                deleteCloudDirectory(target); sendHttpText(exchange, 400, "Replay ZIP must contain manifest.json and events.ndjson"); return;
            }
            String suppliedName = exchange.getRequestHeaders().getFirst("X-Replay-Filename");
            String displayName = suppliedName == null ? id : suppliedName.replaceAll("[\\r\\n\\\\/]", "").trim();
            if (displayName.length() > 100) displayName = displayName.substring(0, 100);
            Files.writeString(target.resolve("display_name.txt"), displayName.isBlank() ? id : displayName, StandardCharsets.UTF_8);
            sendHttpJson(exchange, 201, "{\"id\":" + quote(id) + ",\"name\":" + quote(displayName) + "}");
        } catch (IOException exception) {
            sendHttpText(exchange, 413, "Upload exceeds configured limit or could not be stored");
        } finally { Files.deleteIfExists(temp); exchange.close(); }
    }

    private void downloadCloudReplay(HttpExchange exchange, String id) throws IOException {
        if (!id.matches("cloud-[0-9]{10,}-[a-f0-9]{8}")) { sendHttpText(exchange, 404, "Not found"); return; }
        Path dir = cloudRoot.resolve(id).normalize();
        if (!dir.startsWith(cloudRoot) || !Files.isRegularFile(dir.resolve("manifest.json")) ||
                !Files.isRegularFile(dir.resolve("events.ndjson"))) { sendHttpText(exchange, 404, "Not found"); return; }
        exchange.getResponseHeaders().set("Content-Type", "application/zip");
        exchange.getResponseHeaders().set("Content-Disposition", "attachment; filename=\"ReplayStudio-" + id + ".zip\"");
        exchange.getResponseHeaders().set("Cache-Control", "no-store");
        exchange.sendResponseHeaders(200, 0);
        try (ZipOutputStream zip = new ZipOutputStream(exchange.getResponseBody())) {
            addZipEntry(zip, dir.resolve("manifest.json"), "manifest.json");
            addZipEntry(zip, dir.resolve("events.ndjson"), "events.ndjson");
            for (String optional : List.of("client-events.ndjson", "display_name.txt"))
                if (Files.isRegularFile(dir.resolve(optional))) addZipEntry(zip, dir.resolve(optional), optional);
        } finally { exchange.close(); }
    }

    private void deleteCloudReplay(HttpExchange exchange, String id) throws IOException {
        if (!id.matches("cloud-[0-9]{10,}-[a-f0-9]{8}")) { sendHttpText(exchange, 404, "Not found"); return; }
        Path dir = cloudRoot.resolve(id).normalize();
        if (!dir.startsWith(cloudRoot) || !Files.isDirectory(dir)) { sendHttpText(exchange, 404, "Not found"); return; }
        deleteCloudDirectory(dir); sendHttpText(exchange, 200, "Deleted");
    }

    private void deleteCloudDirectory(Path dir) throws IOException {
        if (!Files.exists(dir)) return;
        try (Stream<Path> paths = Files.walk(dir)) {
            for (Path path : paths.sorted(Comparator.reverseOrder()).toList()) Files.deleteIfExists(path);
        }
    }

    private static long copyLimited(InputStream input, Path target, long limit) throws IOException {
        if (limit < 0) throw new IOException("Upload limit exceeded");
        long total = 0; byte[] buffer = new byte[8192];
        try (OutputStream output = Files.newOutputStream(target, StandardOpenOption.CREATE_NEW, StandardOpenOption.WRITE)) {
            int read;
            while ((read = input.read(buffer)) != -1) {
                total += read;
                if (total > limit) throw new IOException("Upload limit exceeded");
                output.write(buffer, 0, read);
            }
        }
        return total;
    }

    private static void sendHttpJson(HttpExchange exchange, int status, String json) throws IOException {
        byte[] body = json.getBytes(StandardCharsets.UTF_8);
        exchange.getResponseHeaders().set("Content-Type", "application/json; charset=utf-8");
        exchange.getResponseHeaders().set("Cache-Control", "no-store");
        exchange.sendResponseHeaders(status, body.length);
        try (OutputStream output = exchange.getResponseBody()) { output.write(body); }
        finally { exchange.close(); }
    }

    private static void addZipEntry(ZipOutputStream zip, Path source, String entryName) throws IOException {
        zip.putNextEntry(new ZipEntry(entryName));
        Files.copy(source, zip);
        zip.closeEntry();
    }

    private static void sendHttpText(HttpExchange exchange, int status, String message) throws IOException {
        byte[] body = message.getBytes(StandardCharsets.UTF_8);
        exchange.getResponseHeaders().set("Content-Type", "text/plain; charset=utf-8");
        exchange.getResponseHeaders().set("Cache-Control", "no-store");
        exchange.sendResponseHeaders(status, body.length);
        try (var output = exchange.getResponseBody()) { output.write(body); }
        finally { exchange.close(); }
    }

    private void shareReplay(Player player, String id) {
        if (downloadServer == null || !getConfig().getBoolean("download.enabled", false)) {
            player.sendMessage(prefix() + "§cReplay downloads are disabled or the download endpoint failed to start.");
            return;
        }
        Path folder = safeReplay(player.getUniqueId(), id);
        if (!Files.isRegularFile(folder.resolve("manifest.json")) || !Files.isRegularFile(folder.resolve("events.ndjson"))) {
            player.sendMessage(prefix() + "§cReplay not found or not fully saved.");
            return;
        }
        byte[] bytes = new byte[24];
        secureRandom.nextBytes(bytes);
        String token = Base64.getUrlEncoder().withoutPadding().encodeToString(bytes);
        long expiry = System.currentTimeMillis() + TimeUnit.HOURS.toMillis(1);
        shares.put(token, new Share(id, folder, expiry));
        String base = getConfig().getString("download.public-base-url", "").trim().replaceAll("/+$", "");
        if (base.isBlank()) {
            player.sendMessage(prefix() + "§eAdmin must configure download.public-base-url with an HTTPS address.");
            player.sendMessage("§7Share token: §f" + token + " §7| Expires in 1 hour");
            return;
        }
        player.sendMessage(prefix() + "§aReplay download link (expires in 1 hour):");
        player.sendMessage("§b" + base + "/replay/" + token);
    }

    private List<String> list(UUID owner) {
        Path folder = replayRoot.resolve(owner.toString());
        if (!Files.isDirectory(folder)) return List.of();
        try (Stream<Path> paths = Files.list(folder)) {
            return paths.filter(Files::isDirectory).map(p -> p.getFileName().toString())
                    .sorted(Comparator.reverseOrder()).toList();
        } catch (IOException ex) { return List.of(); }
    }

    private Path safeReplay(UUID owner, String id) {
        if (id == null || !id.matches("rs-[0-9]{10,}-[a-f0-9]{8}")) return replayRoot.resolve("__invalid__");
        Path base = replayRoot.resolve(owner.toString()).normalize();
        Path target = base.resolve(id).normalize();
        return target.startsWith(base) ? target : replayRoot.resolve("__invalid__");
    }

    private boolean deleteReplay(UUID owner, String id) {
        Path folder = safeReplay(owner, id);
        if (!Files.isDirectory(folder)) return false;
        shares.entrySet().removeIf(entry -> entry.getValue().directory.equals(folder));
        try (Stream<Path> paths = Files.walk(folder)) {
            for (Path p : paths.sorted(Comparator.reverseOrder()).toList()) Files.deleteIfExists(p);
            return true;
        } catch (IOException ex) { return false; }
    }

    private boolean renameReplay(UUID owner, String id, String name) {
        Path folder = safeReplay(owner, id);
        if (!Files.isRegularFile(folder.resolve("manifest.json"))) return false;
        try {
            Files.writeString(folder.resolve("display_name.txt"), name, StandardCharsets.UTF_8);
            return true;
        } catch (IOException ex) { return false; }
    }

    private String prefix() { return "§8[§bReplayStudio§8] §r"; }

    @Override
    public boolean onCommand(CommandSender sender, Command command, String label, String[] args) {
        boolean adminCommand = command.getName().equalsIgnoreCase("replaystudio");
        if (adminCommand) return adminCommand(sender, args);
        if (!(sender instanceof Player player)) { sender.sendMessage("This command is player-only."); return true; }
        if (args.length == 0) {
            player.sendMessage("§bReplayStudio §7- /replay <start|stop|pause|resume|status|list|info|open|delete|rename>");
            return true;
        }
        String sub = args[0].toLowerCase(Locale.ROOT);
        switch (sub) {
            case "start" -> player.sendMessage(prefix() + (player.hasPermission("replaystudio.record") && startRecording(player) ? "§aRecording started." : "§cCannot start recording (permission, already recording, or storage busy)."));
            case "stop" -> player.sendMessage(prefix() + (stopRecording(player.getUniqueId()) ? "§aRecording saved." : "§cYou are not recording."));
            case "pause" -> {
                Session s = active.get(player.getUniqueId());
                if (s == null || s.paused) player.sendMessage(prefix() + "§cNo active recording to pause.");
                else { s.paused = true; appendControl(s, "record_pause"); player.sendMessage(prefix() + "§eRecording paused."); }
            }
            case "resume" -> {
                Session s = active.get(player.getUniqueId());
                if (s == null || !s.paused) player.sendMessage(prefix() + "§cNo paused recording to resume.");
                else { s.paused = false; appendControl(s, "record_resume"); player.sendMessage(prefix() + "§aRecording resumed."); }
            }
            case "status" -> {
                Session s = active.get(player.getUniqueId());
                player.sendMessage(prefix() + "§7Status: §f" + (s == null ? "NOT_RECORDING" : s.paused ? "PAUSED" : "RECORDING"));
                if (s != null) player.sendMessage("§7Replay ID: §b" + s.id);
            }
            case "list" -> {
                if (!player.hasPermission("replaystudio.view")) return deny(player);
                List<String> ids = list(player.getUniqueId());
                player.sendMessage(prefix() + "§7Saved replays: §f" + ids.size());
                ids.stream().limit(10).forEach(id -> player.sendMessage("§8- §b" + id));
            }
            case "share" -> {
                if (!player.hasPermission("replaystudio.share")) return deny(player);
                if (args.length < 2) player.sendMessage(prefix() + "§cUsage: /replay share <id>");
                else shareReplay(player, args[1]);
            }
            case "info", "open", "delete", "rename" -> {
                if (args.length < 2) { player.sendMessage(prefix() + "§cUsage: /replay " + sub + " <id>"); return true; }
                Path folder = safeReplay(player.getUniqueId(), args[1]);
                if (!Files.isRegularFile(folder.resolve("manifest.json"))) { player.sendMessage(prefix() + "§cReplay not found."); return true; }
                if (sub.equals("info")) player.sendMessage(prefix() + "§7Replay: §b" + args[1] + " §7| Files: manifest.json, events.ndjson");
                else if (sub.equals("open")) {
                    if (!player.hasPermission("replaystudio.view")) return deny(player);
                    String editorUrl = getConfig().getString("editor.base-url", "").trim();
                    if (editorUrl.isBlank()) {
                        player.sendMessage(prefix() + "§cAdmin has not configured editor.base-url yet.");
                        return true;
                    }
                    if (!editorUrl.startsWith("https://")) {
                        player.sendMessage(prefix() + "§ceditor.base-url must use HTTPS.");
                        return true;
                    }
                    player.sendMessage(prefix() + "§aOpen the ReplayStudio browser editor:");
                    player.sendMessage("§b" + editorUrl);
                    player.sendMessage(prefix() + "§7Preparing a one-hour replay ZIP download link...");
                    shareReplay(player, args[1]);
                    player.sendMessage(prefix() + "§7In the editor, choose Import replay and select the downloaded ZIP.");
                }
                else if (sub.equals("delete")) {
                    if (!player.hasPermission("replaystudio.delete")) return deny(player);
                    player.sendMessage(prefix() + (deleteReplay(player.getUniqueId(), args[1]) ? "§aReplay deleted." : "§cDelete failed."));
                } else {
                    if (args.length < 3) { player.sendMessage(prefix() + "§cUsage: /replay rename <id> <name>"); return true; }
                    String name = String.join(" ", Arrays.copyOfRange(args, 2, args.length)).replaceAll("[\\r\\n]", "").trim();
                    if (name.isBlank() || name.length() > 48) player.sendMessage(prefix() + "§cName must be 1-48 characters.");
                    else player.sendMessage(prefix() + (renameReplay(player.getUniqueId(), args[1], name) ? "§aReplay renamed." : "§cRename failed."));
                }
            }
            default -> player.sendMessage("§bReplayStudio §7- /replay <start|stop|pause|resume|status|list|info|open|delete|rename>");
        }
        return true;
    }

    private void appendControl(Session s, String type) {
        long timestamp = System.currentTimeMillis();
        long elapsed = timestamp - s.startedAt;
        String line = "{\"t\":" + elapsed + ",\"timestamp_ms\":" + timestamp +
                ",\"type\":" + quote(type) + ",\"data\":{}}";
        s.eventCount++;
        queue(s, () -> { if (s.writer != null) { s.writer.write(line); s.writer.newLine(); s.writer.flush(); } });
    }

    private boolean adminCommand(CommandSender sender, String[] args) {
        if (!sender.hasPermission("replaystudio.admin")) { sender.sendMessage("§cYou don't have permission."); return true; }
        if (args.length == 0) { sender.sendMessage("§b/replaystudio <version|reload|recordings|inspect|stop|purge>"); return true; }
        switch (args[0].toLowerCase(Locale.ROOT)) {
            case "version" -> sender.sendMessage("§bReplayStudio §f" + getDescription().getVersion());
            case "reload" -> { reloadConfig(); sender.sendMessage("§aConfig reloaded. Sampling interval applies after restart."); }
            case "recordings" -> {
                sender.sendMessage("§bActive recordings: §f" + active.size());
                active.values().forEach(s -> sender.sendMessage("§8- §f" + s.ownerName + " §7| §b" + s.id + " §7| " + (s.paused ? "PAUSED" : "RECORDING")));
            }
            case "inspect", "stop", "purge" -> {
                if (args.length < 2) { sender.sendMessage("§cUsage: /replaystudio " + args[0] + " <online-player>"); return true; }
                Player target = Bukkit.getPlayerExact(args[1]);
                if (target == null) { sender.sendMessage("§cPlayer must be online."); return true; }
                if (args[0].equalsIgnoreCase("inspect")) sender.sendMessage("§f" + target.getName() + " §7status: §b" + (active.containsKey(target.getUniqueId()) ? "RECORDING" : "NOT_RECORDING"));
                if (args[0].equalsIgnoreCase("stop")) sender.sendMessage(stopRecording(target.getUniqueId()) ? "§aRecording stopped." : "§cPlayer is not recording.");
                if (args[0].equalsIgnoreCase("purge")) {
                    int count = 0;
                    for (String id : list(target.getUniqueId())) if (deleteReplay(target.getUniqueId(), id)) count++;
                    sender.sendMessage("§aDeleted " + count + " replay(s).");
                }
            }
            default -> sender.sendMessage("§b/replaystudio <version|reload|recordings|inspect|stop|purge>");
        }
        return true;
    }

    private boolean deny(Player player) { player.sendMessage(prefix() + "§cYou don't have permission."); return true; }

    @Override
    public List<String> onTabComplete(CommandSender sender, Command command, String alias, String[] args) {
        List<String> choices;
        if (command.getName().equalsIgnoreCase("replaystudio")) {
            choices = args.length == 1 ? List.of("version", "reload", "recordings", "inspect", "stop", "purge") : Bukkit.getOnlinePlayers().stream().map(Player::getName).toList();
        } else {
            choices = args.length == 1 ? List.of("start", "stop", "pause", "resume", "status", "list", "info", "open", "delete", "rename") :
                    sender instanceof Player p ? list(p.getUniqueId()) : List.of();
        }
        String prefix = args[args.length - 1].toLowerCase(Locale.ROOT);
        return choices.stream().filter(s -> s.toLowerCase(Locale.ROOT).startsWith(prefix)).toList();
    }

    private static final class Share {
        final String id;
        final Path directory;
        final long expiresAt;
        Share(String id, Path directory, long expiresAt) { this.id = id; this.directory = directory; this.expiresAt = expiresAt; }
    }

    private static final class Session {
        final String id;
        final UUID owner;
        final String ownerName;
        final String worldName;
        final double originX, originY, originZ;
        final long startedAt;
        final Path directory;
        volatile boolean recording = true;
        volatile boolean paused;
        volatile long eventCount;
        volatile long droppedEvents;
        volatile long stoppedAt;
        final Set<UUID> trackedEntities = ConcurrentHashMap.newKeySet();
        final Set<String> snapshotChunkKeys = ConcurrentHashMap.newKeySet();
        BufferedWriter writer;
        int entitySampleCounter;
        volatile BukkitTask snapshotTask;
        volatile int snapshotChunksTotal;
        volatile int snapshotChunksCompleted;
        Session(String id, UUID owner, String ownerName, String worldName,
                double originX, double originY, double originZ, long startedAt, Path directory) {
            this.id = id; this.owner = owner; this.ownerName = ownerName; this.worldName = worldName;
            this.originX = originX; this.originY = originY; this.originZ = originZ;
            this.startedAt = startedAt; this.directory = directory;
        }
    }

    @FunctionalInterface
    private interface IoTask { void run() throws IOException; }
}
