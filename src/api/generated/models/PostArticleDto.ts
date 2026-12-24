/* generated using openapi-typescript-codegen -- do not edit */
/* istanbul ignore file */
/* tslint:disable */
/* eslint-disable */
export type PostArticleDto = {
    /**
     * Article id: the post of its first version, whichever version this post is
     */
    id: string;
    /**
     * IPFS document of the newest version
     */
    reference: string;
    /**
     * Newest title
     */
    title: string;
    /**
     * Newest excerpt, empty when there is none
     */
    excerpt: string;
    /**
     * Newest cover image
     */
    cover: string | null;
    published_at: string;
    /**
     * When the newest version was posted
     */
    updated_at: string;
    /**
     * Whether there is a newer version than the first
     */
    edited: boolean;
};

