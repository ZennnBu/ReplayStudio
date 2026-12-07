package com.aimvortex.replaystudio.client;

import com.mojang.brigadier.Command;
import net.fabricmc.api.ClientModInitializer;
import net.fabricmc.fabric.api.client.command.v2.ClientCommandManager;
import net.fabricmc.fabric.api.client.command.v2.ClientCommandRegistrationCallback;
import net.fabricmc.fabric.api.client.event.lifecycle.v1.ClientTickEvents;
import net.minecraft.client.Minecraft;
import net.minecraft.core.registries.BuiltInRegistries;
import net.minecraft.world.entity.player.Player;
import net.minecraft.world.item.ItemStack;

import java.io.BufferedWriter;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardOpenOption;
import java.util.Locale;

public final class ReplayStudioClient implements ClientModInitializer {
    private static BufferedWriter writer;
    private static Path activeFile;
    private static long startedAt;
    private static long ticks;
    private static long written;
    private static boolean recording;

    @Override
    public void onInitializeClient() {
        ClientCommandRegistrationCallback.EVENT.register((dispatcher, registryAccess) -> {
            dispatcher.register(ClientCommandManager.literal("rsc")
                    .then(ClientCommandManager.literal("start").executes(context -> start(context.getSource().getClient()) ? Command.SINGLE_SUCCESS : 0))
                    .then(ClientCommandManager.literal("stop").executes(context -> stop() ? Command.SINGLE_SUCCESS : 0))
                    .then(ClientCommandManager.literal("status").executes(context -> {
                        context.getSource().sendFeedback(() -> net.minecraft.network.chat.Component.literal(
                                recording ? "ReplayStudio client capture is recording: " + activeFile : "ReplayStudio client capture is stopped."));
                        return Command.SINGLE_SUCCESS;
                    })));
        });

        ClientTickEvents.END_CLIENT_TICK.register(client -> {
            if (!recording) return;
            if (client.player == null || client.level == null) {
                stop();
                return;
            }
            if (++ticks % 2 != 0) return;
            writeSample(client, client.player);
        });
    }

    private static boolean start(Minecraft client) {
        if (recording || client.player == null || client.level == null) return false;
        try {
            Path directory = client.gameDirectory.toPath().resolve("replaystudio").resolve("client-captures");
            Files.createDirectories(directory);
            startedAt = System.currentTimeMillis();
            ticks = 0;
            written = 0;
            String safeServer = client.getCurrentServer() == null ? "singleplayer" :
                    client.getCurrentServer().ip.replaceAll("[^A-Za-z0-9._-]", "_");
            activeFile = directory.resolve("ReplayStudio-" + safeServer + "-" + startedAt + ".ndjson");
            writer = Files.newBufferedWriter(activeFile, StandardCharsets.UTF_8,
                    StandardOpenOption.CREATE_NEW, StandardOpenOption.WRITE);
            recording = true;
            append("{\"t\":0,\"timestamp_ms\":" + startedAt + ",\"type\":\"client_record_start\",\"data\":{\"dimension\":\"" +
                    escape(client.level.dimension().location().toString()) + "\"}}");
            client.player.displayClientMessage(net.minecraft.network.chat.Component.literal(
                    "§bReplayStudio§7: Client sidecar recording started."), false);
            return true;
        } catch (IOException exception) {
            closeWriter();
            client.player.displayClientMessage(net.minecraft.network.chat.Component.literal(
                    "§cReplayStudio: Could not create client capture file: " + exception.getMessage()), false);
            return false;
        }
    }

    private static void writeSample(Minecraft client, Player player) {
        ItemStack held = player.getMainHandItem();
        var velocity = player.getDeltaMovement();
        String dimension = escape(client.level.dimension().location().toString());
        String item = escape(BuiltInRegistries.ITEM.getKey(held.getItem()).toString());
        String data = "{\"dimension\":\"" + dimension + "\",\"x\":" + player.getX() +
                ",\"y\":" + player.getY() + ",\"z\":" + player.getZ() +
                ",\"yaw\":" + player.getYRot() + ",\"pitch\":" + player.getXRot() +
                ",\"vx\":" + velocity.x + ",\"vy\":" + velocity.y + ",\"vz\":" + velocity.z +
                ",\"on_ground\":" + player.onGround() + ",\"sprinting\":" + player.isSprinting() +
                ",\"crouching\":" + player.isCrouching() + ",\"swimming\":" + player.isSwimming() +
                ",\"fall_distance\":" + player.fallDistance + ",\"health\":" + player.getHealth() +
                ",\"food\":" + player.getFoodData().getFoodLevel() + ",\"held_item\":\"" + item + "\"}";
        append("{\"t\":" + (System.currentTimeMillis() - startedAt) + ",\"timestamp_ms\":" +
                System.currentTimeMillis() + ",\"type\":\"client_player_sample\",\"data\":" + data + "}");
        if (++written % 20 == 0 && writer != null) {
            try { writer.flush(); } catch (IOException ignored) { stop(); }
        }
    }

    private static void append(String line) {
        if (writer == null) return;
        try {
            writer.write(line);
            writer.newLine();
        } catch (IOException exception) {
            stop();
        }
    }

    private static boolean stop() {
        if (!recording && writer == null) return false;
        if (writer != null) {
            try {
                append("{\"t\":" + (System.currentTimeMillis() - startedAt) +
                        ",\"timestamp_ms\":" + System.currentTimeMillis() + ",\"type\":\"client_record_stop\",\"data\":{}}");
                writer.flush();
            } catch (IOException ignored) {
                // The sidecar remains usable up to its last successfully written line.
            }
        }
        closeWriter();
        recording = false;
        return true;
    }

    private static void closeWriter() {
        if (writer != null) {
            try { writer.close(); } catch (IOException ignored) {}
            writer = null;
        }
    }

    private static String escape(String value) {
        return value.replace("\\", "\\\\").replace("\"", "\\\"")
                .replace("\n", "\\n").replace("\r", "\\r");
    }
}
