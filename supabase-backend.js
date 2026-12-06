import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { SUPABASE_PUBLISHABLE_KEY, SUPABASE_URL } from "./supabase-config.js";

const IMAGE_BUCKET = "facepc-images";

export function createFacePCBackend() {
  const client = createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
    auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true },
  });

  function onAuthChange(callback) {
    return client.auth.onAuthStateChange((_event, session) => callback(session?.user || null));
  }

  async function signInWithGoogle() {
    const { error } = await client.auth.signInWithOAuth({
      provider: "google",
      options: { redirectTo: window.location.href.split("#")[0] },
    });
    if (error) throw error;
  }

  async function signOut() {
    const { error } = await client.auth.signOut();
    if (error) throw error;
  }

  async function getProfile(user) {
    const { data, error } = await client.from("profiles").select("*").eq("id", user.id).maybeSingle();
    if (error) throw error;
    if (data) return data;
    const googleName = user.user_metadata?.full_name || user.user_metadata?.name || "アート学生";
    const profile = {
      id: user.id,
      nickname: String(googleName).slice(0, 30) || "アート学生",
      dept: "情報デザイン学科",
      icon: "🌼",
      bio: "",
    };
    await saveProfile(user, profile);
    return profile;
  }

  async function saveProfile(user, profile) {
    const row = {
      id: user.id,
      nickname: profile.nickname,
      dept: profile.dept,
      icon: profile.icon,
      bio: profile.bio,
      updated_at: new Date().toISOString(),
    };
    const { error } = await client.from("profiles").upsert(row, { onConflict: "id" });
    if (error) throw error;
  }

  async function loadState(userId) {
    const { data: rows, error } = await client.from("posts").select("*").order("created_at", { ascending: false });
    if (error) throw error;
    const ids = rows.map((row) => row.id);
    let summary = [];
    if (ids.length) {
      const { data, error: summaryError } = await client.rpc("facepc_reaction_summary", {
        requested_post_ids: ids,
      });
      if (summaryError) throw summaryError;
      summary = data || [];
    }
    let bookmarks = [];
    if (userId) {
      const { data, error: bookmarkError } = await client.from("bookmarks").select("post_id").eq("user_id", userId);
      if (bookmarkError) throw bookmarkError;
      bookmarks = (data || []).map((row) => row.post_id);
    }
    const reactions = {};
    const posts = rows.map((row) => {
      const stat = summary.find((item) => item.post_id === row.id) || {};
      const mine = { heart: Boolean(stat.my_heart), cool: Boolean(stat.my_cool) };
      reactions[row.id] = mine;
      return {
        id: row.id,
        ownerId: row.owner_id,
        dept: row.dept,
        nickname: row.nickname,
        icon: row.icon,
        bio: row.bio,
        theme: row.theme,
        description: row.description,
        extra: row.extra,
        layers: row.layers || [],
        counts: {
          heart: Math.max(0, Number(stat.heart_count || 0) - Number(mine.heart)),
          cool: Math.max(0, Number(stat.cool_count || 0) - Number(mine.cool)),
        },
        createdAt: row.created_at,
      };
    });
    return { posts, reactions, saved: bookmarks };
  }

  function dataUrlToBlob(dataUrl) {
    const [header, encoded] = dataUrl.split(",");
    const mime = header.match(/data:(.*?);base64/)?.[1] || "image/jpeg";
    const binary = atob(encoded);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return new Blob([bytes], { type: mime });
  }

  async function savePost(user, post, layers, oldPost) {
    const postId = post.id;
    const newPaths = [];
    try {
      const storedLayers = await Promise.all(layers.map(async (layer) => {
        if (layer.path && !layer.src.startsWith("data:")) return layer;
        const mime = layer.src.match(/^data:([^;]+)/)?.[1] || "image/jpeg";
        const ext = mime.split("/")[1]?.replace("jpeg", "jpg") || "jpg";
        const path = `${user.id}/${postId}/${crypto.randomUUID()}.${ext}`;
        const { error } = await client.storage.from(IMAGE_BUCKET).upload(path, dataUrlToBlob(layer.src), {
          contentType: mime,
          upsert: false,
        });
        if (error) throw error;
        newPaths.push(path);
        const { data } = client.storage.from(IMAGE_BUCKET).getPublicUrl(path);
        return { ...layer, path, src: data.publicUrl };
      }));
      const row = {
        owner_id: user.id,
        dept: post.dept,
        nickname: post.nickname,
        icon: post.icon,
        bio: post.bio || "",
        theme: post.theme,
        description: post.description || "",
        extra: post.extra || "",
        layers: storedLayers,
        updated_at: new Date().toISOString(),
      };
      const result = oldPost
        ? await client.from("posts").update(row).eq("id", postId).eq("owner_id", user.id).select("id").single()
        : await client.from("posts").insert({ id: postId, ...row }).select("id").single();
      if (result.error) throw result.error;
      const retained = new Set(storedLayers.map((layer) => layer.path).filter(Boolean));
      const removed = (oldPost?.layers || []).map((layer) => layer.path).filter((path) => path && !retained.has(path));
      if (removed.length) await client.storage.from(IMAGE_BUCKET).remove(removed);
      return result.data.id;
    } catch (error) {
      if (newPaths.length) await client.storage.from(IMAGE_BUCKET).remove(newPaths);
      throw error;
    }
  }

  async function deletePost(user, post) {
    const { data, error } = await client.from("posts").delete().eq("id", post.id).eq("owner_id", user.id).select("id");
    if (error) throw error;
    if (!data?.length) throw new Error("この投稿を削除する権限がありません。");
    const paths = (post.layers || []).map((layer) => layer.path).filter(Boolean);
    if (paths.length) {
      const { error: storageError } = await client.storage.from(IMAGE_BUCKET).remove(paths);
      if (storageError) console.warn("画像を削除できませんでした", storageError);
    }
  }

  async function toggleReaction(user, postId, type) {
    const { data, error } = await client.from("reactions").select("post_id").eq("post_id", postId).eq("user_id", user.id).eq("type", type).maybeSingle();
    if (error) throw error;
    const request = data
      ? client.from("reactions").delete().eq("post_id", postId).eq("user_id", user.id).eq("type", type)
      : client.from("reactions").insert({ post_id: postId, user_id: user.id, type });
    const { error: changeError } = await request;
    if (changeError) throw changeError;
  }

  async function toggleBookmark(user, postId, isSaved) {
    const request = isSaved
      ? client.from("bookmarks").delete().eq("post_id", postId).eq("user_id", user.id)
      : client.from("bookmarks").insert({ post_id: postId, user_id: user.id });
    const { error } = await request;
    if (error) throw error;
  }

  function subscribePosts(callback) {
    return client.channel("facepc-posts")
      .on("postgres_changes", { event: "*", schema: "public", table: "posts" }, callback)
      .subscribe();
  }

  return {
    onAuthChange,
    signInWithGoogle,
    signOut,
    getProfile,
    saveProfile,
    loadState,
    savePost,
    deletePost,
    toggleReaction,
    toggleBookmark,
    subscribePosts,
  };
}
